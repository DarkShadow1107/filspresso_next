using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Filspresso.Core.Api;
using Filspresso.Core.Streaming;
using Filspresso.Sandbox;
using Microsoft.Extensions.AI;

namespace Filspresso.Harness;

/// <summary>
/// Maps the Microsoft.Extensions.AI chat contract onto the native agent contract and back.
/// </summary>
/// <remarks>
/// The native wire format is deliberately narrower than the general chat contract: one
/// current user message, a system prompt, completed conversation turns and paired tool
/// exchanges, with a closed flat tool schema. Anything the wire cannot represent exactly is
/// rejected instead of silently dropped, and every value that crosses the boundary is
/// bounded. This type owns mapping and validation only; it never executes a tool, asks for
/// consent or talks to a sandbox.
/// </remarks>
internal static class FilspressoChatMapping
{
    internal const string ModeProperty = "filspresso.mode";
    private const string EffectProperty = "effect";
    private const string RequiresApprovalProperty = "requiresApproval";
    private const string WorkspacePathDescription = "Workspace-relative path using / separators; no traversal, drive, device or absolute paths.";

    private const int MaxMessages = 64;
    private const int MaxContentsPerMessage = 32;
    private const int MaxTools = 32;
    private const int MaxConversationTurns = 16;
    private const int MaxHistoryExchanges = 24;
    private const int MaxAssistantCharacters = 32_768;
    private const int MaxUserCharacters = 32_768;
    private const int MaxSystemCharacters = 32_768;
    private const int MaxToolResultCharacters = 16_384;
    private const int MaxHistoryCharacters = 262_144;
    private const int MaxToolCallsInReply = 8;

    private static readonly Regex CallIdPattern = new(@"\A[A-Za-z0-9_-]{1,64}\z", RegexOptions.CultureInvariant);
    private static readonly Regex RunIdPattern = new(@"\Adsk-[0-9a-f]{24}\z", RegexOptions.CultureInvariant);

    internal static AgentModelRequest ToAgentModelRequest(IEnumerable<ChatMessage> messages, ChatOptions? options,
        string? defaultModelId, AgentMode defaultMode)
    {
        ArgumentNullException.ThrowIfNull(messages);
        var list = messages.ToArray();
        if (list.Length is 0 or > MaxMessages)
            throw new ArgumentException($"The chat must contain between 1 and {MaxMessages} messages.", nameof(messages));
        foreach (var message in list) ValidateMessage(message);

        var system = new List<string>();
        var start = 0;
        while (start < list.Length && list[start].Role == ChatRole.System)
        {
            if (list[start].Text is { Length: > 0 } text) system.Add(text);
            start++;
        }
        if (start < list.Length && list.Skip(start).Any(message => message.Role == ChatRole.System))
            throw new NotSupportedException("System instructions must precede the conversation.");
        if (start == list.Length)
            throw new ArgumentException("The chat must contain at least one user message.", nameof(messages));

        // Consecutive user messages are one logical turn; the native protocol has no
        // representation for two user messages in a row.
        var users = new List<StringBuilder>();
        var after = new List<List<ChatMessage>>();
        for (var index = start; index < list.Length; index++)
        {
            var message = list[index];
            if (message.Role == ChatRole.User)
            {
                if (users.Count == 0 || after[^1].Count > 0)
                {
                    users.Add(new StringBuilder(message.Text));
                    after.Add(new List<ChatMessage>());
                }
                else users[^1].Append("\n\n").Append(message.Text);
            }
            else
            {
                if (users.Count == 0)
                    throw new NotSupportedException("Assistant or tool messages cannot precede the first user message.");
                after[^1].Add(message);
            }
        }

        var mode = ReadMode(options, defaultMode);
        var tools = MapTools(options?.Tools, options?.ToolMode);
        var registry = tools.ToDictionary(tool => tool.Name, StringComparer.Ordinal);
        var seenCallIds = new HashSet<string>(StringComparer.Ordinal);
        var conversation = new List<AgentConversationTurn>();
        for (var index = 0; index < users.Count - 1; index++)
        {
            if (conversation.Count >= MaxConversationTurns)
                throw new ArgumentException("The conversation exceeds the native agent turn limit.");
            var segment = ParseSegment(after[index], registry, seenCallIds);
            if (segment.FinalText.Length == 0 && segment.Exchanges.Count == 0)
                throw new InvalidDataException("A completed conversation turn must contain an assistant reply.");
            conversation.Add(new AgentConversationTurn(users[index].ToString(), segment.FinalText, segment.Exchanges));
        }

        var trailing = ParseSegment(after[^1], registry, seenCallIds);
        if (trailing.FinalText.Length > 0)
            throw new InvalidDataException("A request cannot end with an assistant answer; send the next user message instead.");
        if (trailing.Exchanges.Count > MaxHistoryExchanges)
            throw new ArgumentException("The tool history exceeds the native agent exchange limit.");

        var userMessage = users[^1].ToString();
        if (string.IsNullOrWhiteSpace(userMessage))
            throw new ArgumentException("The final user message must not be empty.", nameof(messages));
        CheckLength(userMessage, MaxUserCharacters, "user message");

        var systemPrompt = string.Join("\n\n", system.Concat(
            options?.Instructions is { Length: > 0 } instructions ? new[] { instructions } : Array.Empty<string>()));
        CheckLength(systemPrompt, MaxSystemCharacters, "system instructions");

        var model = options?.ModelId ?? defaultModelId;
        if (string.IsNullOrWhiteSpace(model) || model.Length > 128)
            throw new ArgumentException("A model id is required and must be at most 128 characters.", nameof(options));
        var temperature = options?.Temperature ?? 0.7f;
        if (!float.IsFinite(temperature) || temperature is < 0 or > 2)
            throw new ArgumentOutOfRangeException(nameof(options), "Temperature must be between 0 and 2.");
        var maxTokens = options?.MaxOutputTokens ?? 2048;
        if (maxTokens is < 1 or > 131_072)
            throw new ArgumentOutOfRangeException(nameof(options), "MaxOutputTokens must be between 1 and 131072.");
        RejectUnsupported(options);

        var turn = new Turn(userMessage, model, systemPrompt.Length == 0 ? null : systemPrompt, temperature, maxTokens)
        {
            Mode = mode,
            Conversation = Array.AsReadOnly(conversation.ToArray()),
        };
        var contextCharacters = (long)systemPrompt.Length + userMessage.Length +
            tools.Sum(tool => (long)tool.Name.Length + tool.Description.Length + tool.Parameters.ToJsonSchema().GetRawText().Length) +
            JsonSerializer.Serialize(turn.Conversation).Length;
        if (contextCharacters > MaxHistoryCharacters)
            throw new ArgumentException("The native agent context exceeds the bounded history size.");
        return new AgentModelRequest(turn, tools, Array.AsReadOnly(trailing.Exchanges.ToArray()));
    }

    internal static AgentModelReply.Completed ValidateReply(AgentModelReply reply, AgentModelRequest request)
    {
        ArgumentNullException.ThrowIfNull(reply);
        ArgumentNullException.ThrowIfNull(request);
        switch (reply)
        {
            case AgentModelReply.Completed completed:
                if (completed.Version != 1 || completed.Text is null || completed.Text.Length > MaxAssistantCharacters ||
                    completed.ToolCalls is null || completed.ToolCalls.Count > MaxToolCallsInReply ||
                    completed.Usage is not { } usage || usage.IsEmpty || usage.InputTokens < 0 || usage.OutputTokens < 0 ||
                    usage.OutputTokens > request.Turn.MaxTokens || !Enum.IsDefined(completed.Reason) ||
                    (completed.RunId is { } runId && !RunIdPattern.IsMatch(runId)))
                    throw new InvalidDataException("The native agent reply was invalid, unmetered or oversized.");
                var validFinish = completed.Reason switch
                {
                    AgentFinishReason.Answer => completed.ToolCalls.Count == 0,
                    AgentFinishReason.ToolCalls => completed.ToolCalls.Count > 0,
                    AgentFinishReason.Length => completed.ToolCalls.Count == 0,
                    _ => false,
                };
                if (!validFinish)
                    throw new InvalidDataException("The native agent reply did not finish a complete answer/tool-call group.");
                var registry = request.Tools.ToDictionary(tool => tool.Name, StringComparer.Ordinal);
                var seen = new HashSet<string>(request.History
                    .Concat(request.Turn.Conversation.SelectMany(turn => turn.History))
                    .SelectMany(group => group.Invocations.Select(item => item.Call.Id)), StringComparer.Ordinal);
                foreach (var call in completed.ToolCalls)
                {
                    if (call is null || !IsCallId(call.Id) || !seen.Add(call.Id) || call.Name is null ||
                        !registry.TryGetValue(call.Name, out var tool) || !tool.Parameters.TryValidate(call.ArgumentsJson, out _))
                        throw new InvalidDataException("The native agent reply contained an invalid, repeated or unknown tool call.");
                }
                if (seen.Count > 48)
                    throw new InvalidDataException("The native agent reply exceeded the conversation tool-call limit.");
                if (completed.ToolCalls.Any(call => call.Name == "question") && completed.ToolCalls.Count != 1)
                    throw new InvalidDataException("A clarification must be the only tool call in its reply.");
                return completed;
            case AgentModelReply.Refused refused:
                throw new FilspressoChatException(refused.Error == ApiError.None ? ApiError.Unexpected : refused.Error,
                    refused.Message ?? "The native agent refused the request.");
            case AgentModelReply.Incomplete:
                throw new FilspressoChatException(ApiError.Upstream,
                    "The native agent response was incomplete. No automatic retry was attempted.");
            default:
                throw new InvalidDataException("The native agent returned an unknown reply.");
        }
    }

    internal static ChatResponse ToChatResponse(AgentModelReply reply, AgentModelRequest request)
    {
        var completed = ValidateReply(reply, request);
        var contents = new List<AIContent>();
        if (completed.Text!.Length > 0) contents.Add(new TextContent(completed.Text));
        foreach (var call in completed.ToolCalls!) contents.Add(ToFunctionCall(call));
        var response = new ChatResponse(new ChatMessage(ChatRole.Assistant, contents))
        {
            FinishReason = FinishReason(completed.Reason),
            ModelId = request.Turn.ModelKey,
            ResponseId = completed.RunId,
            Usage = ToUsage(completed.Usage!.Value),
            RawRepresentation = completed,
        };
        Decorate(response, completed);
        return response;
    }

    internal static IEnumerable<ChatResponseUpdate> ToChatResponseUpdates(AgentModelReply.Completed completed,
        AgentModelRequest request, int maxTextChunkCharacters)
    {
        ArgumentNullException.ThrowIfNull(completed);
        ArgumentNullException.ThrowIfNull(request);
        var role = ChatRole.Assistant;
        var first = true;
        foreach (var chunk in Chunk(completed.Text!, maxTextChunkCharacters))
        {
            var update = new ChatResponseUpdate(first ? role : (ChatRole?)null, chunk);
            Decorate(update, completed, request);
            first = false;
            yield return update;
        }
        foreach (var call in completed.ToolCalls!)
        {
            var update = new ChatResponseUpdate(first ? role : (ChatRole?)null, new List<AIContent> { ToFunctionCall(call) });
            Decorate(update, completed, request);
            first = false;
            yield return update;
        }
        var final = new ChatResponseUpdate(first ? role : (ChatRole?)null,
            new List<AIContent> { new UsageContent(ToUsage(completed.Usage!.Value)) });
        Decorate(final, completed, request);
        final.FinishReason = FinishReason(completed.Reason);
        yield return final;
    }

    private static void Decorate(ChatResponse response, AgentModelReply.Completed completed)
    {
        if (response.AdditionalProperties is not { } properties) return;
        if (completed.SettlementRecorded) properties["filspresso.settlementRecorded"] = true;
        if (completed.Compaction is { } compaction) properties["filspresso.compaction"] = compaction;
    }

    private static void Decorate(ChatResponseUpdate update, AgentModelReply.Completed completed, AgentModelRequest request)
    {
        update.MessageId = completed.RunId;
        update.ResponseId = completed.RunId;
        update.ModelId = request.Turn.ModelKey;
        update.RawRepresentation = completed;
        if (update.AdditionalProperties is not { } properties) return;
        if (completed.SettlementRecorded) properties["filspresso.settlementRecorded"] = true;
    }

    private static FunctionCallContent ToFunctionCall(ToolCall call)
    {
        var arguments = JsonSerializer.Deserialize<Dictionary<string, object?>>(call.ArgumentsJson) ??
            new Dictionary<string, object?>();
        return new FunctionCallContent(call.Id, call.Name, arguments);
    }

    private static UsageDetails ToUsage(TokenUsage usage) => new()
    {
        InputTokenCount = usage.InputTokens,
        OutputTokenCount = usage.OutputTokens,
        TotalTokenCount = (long)usage.InputTokens + usage.OutputTokens,
    };

    private static ChatFinishReason FinishReason(AgentFinishReason reason) => reason switch
    {
        AgentFinishReason.Answer => ChatFinishReason.Stop,
        AgentFinishReason.ToolCalls => ChatFinishReason.ToolCalls,
        AgentFinishReason.Length => ChatFinishReason.Length,
        _ => throw new InvalidDataException("The native agent reply declared an unknown finish reason."),
    };

    private static ParsedSegment ParseSegment(IReadOnlyList<ChatMessage> messages,
        IReadOnlyDictionary<string, ToolDefinition> registry, HashSet<string> seenCallIds)
    {
        var finalText = new StringBuilder();
        var exchanges = new List<AgentExchange>();
        PendingGroup? pending = null;
        foreach (var message in messages)
        {
            if (message.Role == ChatRole.Assistant)
            {
                if (pending is not null)
                    throw new InvalidDataException("An assistant message interrupted an unanswered tool-call group.");
                var calls = message.Contents.OfType<FunctionCallContent>().ToArray();
                if (calls.Length == 0)
                {
                    if (finalText.Length > 0)
                        throw new InvalidDataException("A chat turn may contain only one final assistant answer.");
                    finalText.Append(message.Text);
                    continue;
                }
                var mapped = new List<ToolCall>(calls.Length);
                foreach (var call in calls)
                {
                    var id = call.CallId;
                    if (!IsCallId(id) || !seenCallIds.Add(id!))
                        throw new InvalidDataException("A tool-call id was invalid or repeated across the conversation.");
                    if (call.Name is null || !registry.TryGetValue(call.Name, out var tool))
                        throw new InvalidDataException("An assistant tool call referenced a tool that was not offered.");
                    var arguments = JsonSerializer.Serialize(call.Arguments);
                    if (!tool.Parameters.TryValidate(arguments, out var error))
                        throw new InvalidDataException(error);
                    mapped.Add(new ToolCall(id!, call.Name, arguments));
                }
                pending = new PendingGroup(message.Text, mapped);
            }
            else if (message.Role == ChatRole.Tool)
            {
                if (pending is null)
                    throw new InvalidDataException("A tool result must follow an assistant tool-call message.");
                foreach (var result in message.Contents.OfType<FunctionResultContent>()) pending.Resolve(result);
                if (pending.Resolved == pending.Calls.Count)
                {
                    exchanges.Add(new AgentExchange(pending.Text, pending.Invocations()));
                    pending = null;
                }
            }
            else throw new InvalidDataException("Only assistant and tool messages may follow a user message.");
        }
        if (pending is not null) throw new InvalidDataException("The final tool-call group has no paired tool results.");
        return new ParsedSegment(finalText.ToString(), Array.AsReadOnly(exchanges.ToArray()));
    }

    private static ToolInvocation ToInvocation(ToolCall call, FunctionResultContent result)
    {
        var text = ResultText(result.Result);
        CheckLength(text, MaxToolResultCharacters, "tool result");
        var invocation = result.Exception is { } exception
            ? new ToolInvocation(call, new ToolResult(-1, string.Empty, Clip(exception.Message, MaxToolResultCharacters), TimeSpan.Zero, false))
            {
                Refused = true,
            }
            : new ToolInvocation(call, new ToolResult(0, text, string.Empty, TimeSpan.Zero, false));
        if (call.Name == "question" && result.Exception is null) invocation = invocation with { InteractionContent = text };
        return invocation;
    }

    private static string ResultText(object? result) => result switch
    {
        null => string.Empty,
        string text => text,
        JsonElement element => element.GetRawText(),
        _ => JsonSerializer.Serialize(result),
    };

    private static string Clip(string text, int limit)
    {
        const string marker = "\n[Tool output truncated.]";
        return text.Length <= limit ? text : limit < marker.Length ? marker[..limit] : text[..(limit - marker.Length)] + marker;
    }

    private static void ValidateMessage(ChatMessage message)
    {
        ArgumentNullException.ThrowIfNull(message);
        if (message.Role != ChatRole.System && message.Role != ChatRole.User &&
            message.Role != ChatRole.Assistant && message.Role != ChatRole.Tool)
            throw new NotSupportedException($"Chat role '{message.Role}' is not supported by the native agent protocol.");
        var contents = message.Contents;
        if (contents.Count > MaxContentsPerMessage)
            throw new ArgumentException("A chat message declares too many content parts.");
        foreach (var content in contents)
        {
            switch (content)
            {
                case null:
                    throw new ArgumentException("A chat message contains a null content part.");
                case TextContent text:
                    if (message.Role == ChatRole.Tool)
                        throw new NotSupportedException("Tool messages carry function results, not text.");
                    var value = text.Text;
                    if (value is null) throw new ArgumentException("A text content part has no text.");
                    CheckLength(value, MaxAssistantCharacters, "message text");
                    break;
                case FunctionCallContent call:
                    if (message.Role != ChatRole.Assistant)
                        throw new NotSupportedException("Only assistant messages may contain function calls.");
                    if (!IsCallId(call.CallId) || string.IsNullOrWhiteSpace(call.Name) || call.Name.Length > 64 ||
                        call.Arguments is null || call.Exception is not null)
                        throw new ArgumentException("A function call must have a bounded id, name and argument object.");
                    break;
                case FunctionResultContent result:
                    if (message.Role != ChatRole.Tool)
                        throw new NotSupportedException("Only tool messages may contain function results.");
                    if (!IsCallId(result.CallId))
                        throw new ArgumentException("A function result must reference a bounded tool-call id.");
                    break;
                default:
                    throw new NotSupportedException($"Content type '{content.GetType().Name}' is not supported by the native agent protocol.");
            }
        }
    }

    private static IReadOnlyList<ToolDefinition> MapTools(IList<AITool>? tools, ChatToolMode? mode)
    {
        if (mode is RequiredChatToolMode required)
            throw new NotSupportedException(required.RequiredFunctionName is { } name
                ? $"Tool mode requiring '{name}' cannot be represented by the native agent protocol."
                : "Tool mode requiring a call cannot be represented by the native agent protocol.");
        if (tools is null || tools.Count == 0 || mode is NoneChatToolMode) return Array.Empty<ToolDefinition>();
        if (tools.Count > MaxTools) throw new ArgumentException($"At most {MaxTools} tools may be offered.");
        var mapped = new List<ToolDefinition>(tools.Count);
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var tool in tools)
        {
            if (tool is not AIFunctionDeclaration declaration)
                throw new NotSupportedException("Only function declaration tools can be sent to the native agent protocol.");
            var name = declaration.Name;
            if (!ToolArgumentSchema.IsIdentifier(name) || !names.Add(name))
                throw new ArgumentException($"Tool name '{name}' is invalid or repeated.");
            var description = declaration.Description;
            if (string.IsNullOrWhiteSpace(description) || description.Length > 2048)
                throw new ArgumentException($"Tool '{name}' must have a bounded description.");
            var parameters = name == "question" ? QuestionParameters(declaration) : ParseSchema(declaration.JsonSchema, name);
            mapped.Add(new ToolDefinition(name, description, parameters, Effect(tool, name))
            {
                RequiresApproval = ReadBoolean(tool.AdditionalProperties, RequiresApprovalProperty),
            });
        }
        return Array.AsReadOnly(mapped.ToArray());
    }

    private static ToolArgumentSchema QuestionParameters(AIFunctionDeclaration declaration)
    {
        if (!JsonNode.DeepEquals(JsonNode.Parse(declaration.JsonSchema.GetRawText()),
            JsonNode.Parse(AgentQuestionProtocol.Schema.GetRawText())))
            throw new ArgumentException("The question tool must declare the canonical bounded question schema.");
        return ToolArgumentSchema.ForQuestions();
    }

    private static ToolEffect Effect(AITool tool, string name)
    {
        if (name == "question") return ToolEffect.Interaction;
        var effect = ReadString(tool.AdditionalProperties, EffectProperty) switch
        {
            null or "mutation" => ToolEffect.Mutation,
            "read_only" => ToolEffect.ReadOnly,
            "execution" => ToolEffect.Execution,
            "interaction" => ToolEffect.Interaction,
            var value => throw new ArgumentException($"Tool '{name}' declares unknown effect '{value}'."),
        };
        if (effect == ToolEffect.Interaction)
            throw new ArgumentException("Only the question tool may declare the interaction effect.");
        return effect;
    }

    private static ToolArgumentSchema ParseSchema(JsonElement schema, string toolName)
    {
        if (schema.ValueKind != JsonValueKind.Object)
            throw new ArgumentException($"Tool '{toolName}' parameters must be a JSON object schema.");
        var allowed = new HashSet<string>(StringComparer.Ordinal) { "type", "properties", "required", "additionalProperties" };
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in schema.EnumerateObject())
            if (!seen.Add(property.Name) || !allowed.Contains(property.Name))
                throw new ArgumentException($"Tool '{toolName}' parameters use unsupported schema keyword '{property.Name}'.");
        if (!schema.TryGetProperty("type", out var type) || type.ValueKind != JsonValueKind.String || type.GetString() != "object")
            throw new ArgumentException($"Tool '{toolName}' parameters must declare an object schema.");
        if (schema.TryGetProperty("additionalProperties", out var additional) && additional.ValueKind != JsonValueKind.False)
            throw new ArgumentException($"Tool '{toolName}' parameters must not allow additional properties.");
        var parameters = new Dictionary<string, ToolParameter>(StringComparer.Ordinal);
        if (schema.TryGetProperty("properties", out var properties))
        {
            if (properties.ValueKind != JsonValueKind.Object)
                throw new ArgumentException($"Tool '{toolName}' parameters must declare an object of properties.");
            foreach (var property in properties.EnumerateObject())
            {
                if (parameters.Count >= 32)
                    throw new ArgumentException($"Tool '{toolName}' declares more than 32 parameters.");
                if (!ToolArgumentSchema.IsIdentifier(property.Name) || parameters.ContainsKey(property.Name))
                    throw new ArgumentException($"Tool '{toolName}' declares an invalid or repeated parameter name.");
                parameters.Add(property.Name, ParseParameter(property.Name, property.Value, toolName));
            }
        }
        var required = new HashSet<string>(StringComparer.Ordinal);
        if (schema.TryGetProperty("required", out var requiredRows))
        {
            if (requiredRows.ValueKind != JsonValueKind.Array)
                throw new ArgumentException($"Tool '{toolName}' required parameters must be an array.");
            foreach (var row in requiredRows.EnumerateArray())
            {
                var name = row.ValueKind == JsonValueKind.String ? row.GetString() : null;
                if (name is null || !parameters.ContainsKey(name) || !required.Add(name))
                    throw new ArgumentException($"Tool '{toolName}' requires an unknown or repeated parameter.");
            }
        }
        return new ToolArgumentSchema(parameters.ToDictionary(pair => pair.Key,
            pair => pair.Value with { Required = required.Contains(pair.Key) }, StringComparer.Ordinal));
    }

    private static ToolParameter ParseParameter(string name, JsonElement schema, string toolName)
    {
        if (schema.ValueKind != JsonValueKind.Object)
            throw new ArgumentException($"Tool '{toolName}' parameter '{name}' must be a schema object.");
        var keys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in schema.EnumerateObject())
            if (!keys.Add(property.Name))
                throw new ArgumentException($"Tool '{toolName}' parameter '{name}' repeats schema keyword '{property.Name}'.");
        if (!schema.TryGetProperty("type", out var typeRow) || typeRow.ValueKind != JsonValueKind.String)
            throw new ArgumentException($"Tool '{toolName}' parameter '{name}' must declare a type.");
        var description = schema.TryGetProperty("description", out var descriptionRow) && descriptionRow.ValueKind == JsonValueKind.String
            ? descriptionRow.GetString()
            : null;
        switch (typeRow.GetString())
        {
            case "string":
                if (keys.Any(key => key is not ("type" or "description" or "minLength" or "maxLength")))
                    throw new ArgumentException($"Tool '{toolName}' parameter '{name}' uses an unsupported string constraint.");
                var kind = description == WorkspacePathDescription ? ToolParameterKind.WorkspacePath : ToolParameterKind.String;
                return new ToolParameter(kind, MinLength: ReadInt(schema, "minLength", 0, toolName, name),
                    MaxLength: ReadInt(schema, "maxLength", 4096, toolName, name));
            case "integer":
                if (keys.Any(key => key is not ("type" or "description" or "minimum" or "maximum")))
                    throw new ArgumentException($"Tool '{toolName}' parameter '{name}' uses an unsupported integer constraint.");
                return new ToolParameter(ToolParameterKind.Integer,
                    Minimum: ReadInt(schema, "minimum", int.MinValue, toolName, name),
                    Maximum: ReadInt(schema, "maximum", int.MaxValue, toolName, name));
            case "boolean":
                if (keys.Any(key => key is not ("type" or "description")))
                    throw new ArgumentException($"Tool '{toolName}' parameter '{name}' uses an unsupported boolean constraint.");
                return new ToolParameter(ToolParameterKind.Boolean);
            default:
                throw new ArgumentException($"Tool '{toolName}' parameter '{name}' must be a string, integer or boolean.");
        }
    }

    private static int ReadInt(JsonElement schema, string property, int fallback, string toolName, string parameter)
    {
        if (!schema.TryGetProperty(property, out var value)) return fallback;
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var number))
            throw new ArgumentException($"Tool '{toolName}' parameter '{parameter}' has an invalid '{property}'.");
        return number;
    }

    private static void RejectUnsupported(ChatOptions? options)
    {
        if (options is null) return;
        if (options.StopSequences is { Count: > 0 }) throw Unsupported(nameof(ChatOptions.StopSequences));
        if (options.TopP is not null) throw Unsupported(nameof(ChatOptions.TopP));
        if (options.TopK is not null) throw Unsupported(nameof(ChatOptions.TopK));
        if (options.FrequencyPenalty is not null) throw Unsupported(nameof(ChatOptions.FrequencyPenalty));
        if (options.PresencePenalty is not null) throw Unsupported(nameof(ChatOptions.PresencePenalty));
        if (options.Seed is not null) throw Unsupported(nameof(ChatOptions.Seed));
        if (options.ResponseFormat is { } format && format is not ChatResponseFormatText)
            throw Unsupported(nameof(ChatOptions.ResponseFormat));
        if (options.ConversationId is not null) throw Unsupported(nameof(ChatOptions.ConversationId));
        // These two options are still marked experimental by the AI package; they are
        // checked only to reject them, never used.
#pragma warning disable MEAI001
        if (options.ContinuationToken is not null) throw Unsupported(nameof(ChatOptions.ContinuationToken));
        if (options.AllowBackgroundResponses is not null) throw Unsupported(nameof(ChatOptions.AllowBackgroundResponses));
#pragma warning restore MEAI001
        if (options.AllowMultipleToolCalls is not null) throw Unsupported(nameof(ChatOptions.AllowMultipleToolCalls));
        if (options.RawRepresentationFactory is not null) throw Unsupported(nameof(ChatOptions.RawRepresentationFactory));
        if (options.AdditionalProperties is { } properties)
            foreach (var key in properties.Keys)
                if (!string.Equals(key, ModeProperty, StringComparison.Ordinal))
                    throw Unsupported($"additional property '{key}'");
    }

    private static NotSupportedException Unsupported(string name) =>
        new($"Chat option '{name}' cannot be represented by the native agent protocol.");

    private static AgentMode ReadMode(ChatOptions? options, AgentMode fallback)
    {
        if (options?.AdditionalProperties is not { } properties ||
            !properties.TryGetValue(ModeProperty, out var value) || value is null) return fallback;
        return value switch
        {
            AgentMode mode when Enum.IsDefined(mode) => mode,
            "chat" => AgentMode.Chat,
            "plan" => AgentMode.Plan,
            "build" => AgentMode.Build,
            _ => throw new ArgumentException($"Additional property '{ModeProperty}' must be a defined agent mode."),
        };
    }

    private static bool ReadBoolean(IReadOnlyDictionary<string, object?>? properties, string key)
    {
        if (properties is null || !properties.TryGetValue(key, out var value) || value is null) return false;
        return value switch
        {
            bool flag => flag,
            _ => throw new ArgumentException($"Tool metadata '{key}' must be a boolean."),
        };
    }

    private static string? ReadString(IReadOnlyDictionary<string, object?>? properties, string key)
    {
        if (properties is null || !properties.TryGetValue(key, out var value) || value is null) return null;
        return value switch
        {
            string text => text,
            _ => throw new ArgumentException($"Tool metadata '{key}' must be a string."),
        };
    }

    private static bool IsCallId(string? id) => id is not null && CallIdPattern.IsMatch(id);

    private static void CheckLength(string value, int limit, string what)
    {
        if (value.Length > limit) throw new ArgumentException($"The {what} exceeds {limit} characters.");
    }

    private static IEnumerable<string> Chunk(string text, int max)
    {
        for (var start = 0; start < text.Length;)
        {
            var length = Math.Min(max, text.Length - start);
            if (start + length < text.Length && char.IsHighSurrogate(text[start + length - 1])) length--;
            if (length <= 0) length = Math.Min(max, text.Length - start);
            yield return text.Substring(start, length);
            start += length;
        }
    }

    private sealed record ParsedSegment(string FinalText, IReadOnlyList<AgentExchange> Exchanges);

    private sealed class PendingGroup
    {
        public PendingGroup(string text, IReadOnlyList<ToolCall> calls)
        {
            Text = text;
            Calls = calls;
            Results = new FunctionResultContent?[calls.Count];
        }

        public string Text { get; }
        public IReadOnlyList<ToolCall> Calls { get; }
        public FunctionResultContent?[] Results { get; }
        public int Resolved { get; private set; }

        public void Resolve(FunctionResultContent result)
        {
            var index = -1;
            for (var candidate = 0; candidate < Calls.Count; candidate++)
                if (string.Equals(Calls[candidate].Id, result.CallId, StringComparison.Ordinal)) { index = candidate; break; }
            if (index < 0 || Results[index] is not null)
                throw new InvalidDataException("A tool result referenced an unknown or repeated tool-call id.");
            Results[index] = result;
            Resolved++;
        }

        public IReadOnlyList<ToolInvocation> Invocations()
        {
            var invocations = new List<ToolInvocation>(Calls.Count);
            for (var index = 0; index < Calls.Count; index++) invocations.Add(ToInvocation(Calls[index], Results[index]!));
            return Array.AsReadOnly(invocations.ToArray());
        }
    }
}
