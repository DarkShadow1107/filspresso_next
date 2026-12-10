using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Filspresso.Core.Api;
using Filspresso.Core.Streaming;
using Filspresso.Harness;
using Microsoft.Extensions.AI;
using Xunit;

namespace Filspresso.Core.Tests;

public sealed class FilspressoChatClientTests
{
    private const string Model = "test-model";
    private const string RunId = "dsk-0123456789abcdef01234567";
    private static readonly JsonElement ReadSchema = Schema("""
        {"type":"object","properties":{
          "path":{"type":"string","minLength":1,"maxLength":240,
            "description":"Workspace-relative path using / separators; no traversal, drive, device or absolute paths."},
          "line":{"type":"integer","minimum":1,"maximum":1000},
          "raw":{"type":"boolean"}},
         "required":["path"],"additionalProperties":false}
        """);
    private static readonly JsonElement PlainSchema = Schema("""
        {"type":"object","properties":{"path":{"type":"string","minLength":1,"maxLength":240}},
         "required":["path"],"additionalProperties":false}
        """);

    private sealed class FakeTransport : INativeAgentModelTransport
    {
        public Func<AgentModelRequest, CancellationToken, Task<AgentModelReply>>? Send { get; set; }
        public List<AgentModelRequest> Requests { get; } = new();
        public bool SupportsModel(string model) => true;
        public Task<ApiResult<NativeAgentCapabilities>> GetCapabilitiesAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult(ApiResult<NativeAgentCapabilities>.Success(new NativeAgentCapabilities(new[] { Model })));
        public async Task<AgentModelReply> SendAsync(AgentModelRequest request, CancellationToken cancellationToken = default)
        {
            Requests.Add(request);
            return Send is null ? Completed() : await Send(request, cancellationToken);
        }
    }

    private sealed class TestTool : AIFunctionDeclaration
    {
        private readonly string _name;
        private readonly string _description;
        private readonly JsonElement _schema;
        public TestTool(string name, string description, JsonElement schema, Dictionary<string, object?>? properties = null)
        {
            _name = name; _description = description; _schema = schema;
            Properties = properties ?? new Dictionary<string, object?>();
        }
        public Dictionary<string, object?> Properties { get; }
        public override string Name => _name;
        public override string Description => _description;
        public override JsonElement JsonSchema => _schema;
        public override IReadOnlyDictionary<string, object?> AdditionalProperties => Properties;
    }

    private static JsonElement Schema(string json) { using var document = JsonDocument.Parse(json); return document.RootElement.Clone(); }
    private static TestTool ReadFile() => new("read_file", "Read a workspace file.", ReadSchema);
    private static ChatMessage[] Messages(string text = "Hello.") => new[] { new ChatMessage(ChatRole.User, text) };
    private static ChatOptions ToolOptions(params AITool[] tools) => new() { Tools = tools.ToList() };
    private static AgentModelReply.Completed Completed(string text = "Done.", int input = 10, int output = 5, params ToolCall[] calls) =>
        new(text, new TokenUsage(input, output), calls, calls.Length == 0 ? AgentFinishReason.Answer : AgentFinishReason.ToolCalls)
        { RunId = RunId, SettlementRecorded = true };
    private static FilspressoChatClient Client(FakeTransport transport, AgentMode mode = AgentMode.Plan, int chunk = 4096) =>
        new(transport, Model, mode, chunk);
    private static async Task<List<ChatResponseUpdate>> Collect(IAsyncEnumerable<ChatResponseUpdate> updates)
    {
        var list = new List<ChatResponseUpdate>();
        await foreach (var update in updates) list.Add(update);
        return list;
    }

    [Fact]
    public async Task MessagesMapToCurrentTurnPairedHistoryAndCompletedConversation()
    {
        var transport = new FakeTransport();
        using var client = Client(transport);
        var call = new FunctionCallContent("call_1", "read_file", new Dictionary<string, object?> { ["path"] = "a.txt" });
        var messages = new List<ChatMessage>
        {
            new(ChatRole.System, "System one."),
            new(ChatRole.User, "First."),
            new(ChatRole.Assistant, "First answer."),
            new(ChatRole.User, "Second."),
            new(ChatRole.Assistant, new List<AIContent> { new TextContent("Reading."), call }),
            new(ChatRole.Tool, new List<AIContent> { new FunctionResultContent("call_1", "file body") }),
            new(ChatRole.User, "Now summarize."),
        };
        var options = new ChatOptions
        {
            Temperature = 0.2f,
            MaxOutputTokens = 512,
            Instructions = "Global instruction.",
            Tools = new List<AITool> { ReadFile() },
            AdditionalProperties = new AdditionalPropertiesDictionary { ["filspresso.mode"] = AgentMode.Build },
        };

        await client.GetResponseAsync(messages, options);

        var request = Assert.Single(transport.Requests);
        Assert.Equal("Now summarize.", request.Turn.UserMessage);
        Assert.Equal("System one.\n\nGlobal instruction.", request.Turn.SystemPrompt);
        Assert.Equal(Model, request.Turn.ModelKey);
        Assert.Equal(AgentMode.Build, request.Turn.Mode);
        Assert.Equal(0.2, request.Turn.Temperature, 3);
        Assert.Equal(512, request.Turn.MaxTokens);
        Assert.Equal("read_file", Assert.Single(request.Tools).Name);
        Assert.Equal(2, request.Turn.Conversation.Count);
        Assert.Equal("First.", request.Turn.Conversation[0].UserMessage);
        Assert.Equal("First answer.", request.Turn.Conversation[0].AssistantText);
        Assert.Equal("Second.", request.Turn.Conversation[1].UserMessage);
        Assert.Equal(string.Empty, request.Turn.Conversation[1].AssistantText);
        var previousExchange = Assert.Single(request.Turn.Conversation[1].History);
        Assert.Equal("Reading.", previousExchange.AssistantText);
        var previousCall = Assert.Single(previousExchange.Invocations);
        Assert.Equal("call_1", previousCall.Call.Id);
        Assert.Equal("file body", previousCall.Result.StandardOutput);
        Assert.Empty(request.History);
    }

    [Fact]
    public async Task ConsecutiveUserMessagesMergeIntoOneNativeTurn()
    {
        var transport = new FakeTransport();
        using var client = Client(transport);
        await client.GetResponseAsync(new[]
        {
            new ChatMessage(ChatRole.User, "One."),
            new ChatMessage(ChatRole.User, "Two."),
        });
        Assert.Equal("One.\n\nTwo.", Assert.Single(transport.Requests).Turn.UserMessage);
    }

    [Fact]
    public async Task ToolDeclarationsMapToBoundedNativeToolsAndNoneModeDropsThem()
    {
        var transport = new FakeTransport();
        using var client = Client(transport);
        var read = new TestTool("read_file", "Read a workspace file.", ReadSchema,
            new Dictionary<string, object?> { ["effect"] = "read_only", ["requiresApproval"] = true });
        var question = new TestTool("question", AgentQuestionProtocol.Tool.Description, AgentQuestionProtocol.Schema);

        await client.GetResponseAsync(Messages(), new ChatOptions { Tools = new List<AITool> { read, question } });

        var tools = Assert.Single(transport.Requests).Tools;
        Assert.Equal(2, tools.Count);
        var mapped = tools.Single(tool => tool.Name == "read_file");
        Assert.Equal(ToolEffect.ReadOnly, mapped.Effect);
        Assert.True(mapped.RequiresApproval);
        Assert.Equal(ToolParameterKind.WorkspacePath, mapped.Parameters.Properties["path"].Kind);
        Assert.True(mapped.Parameters.Properties["path"].Required);
        Assert.False(mapped.Parameters.Properties["line"].Required);
        Assert.Equal(1, mapped.Parameters.Properties["line"].Minimum);
        Assert.Equal(1000, mapped.Parameters.Properties["line"].Maximum);
        Assert.Equal(ToolParameterKind.Boolean, mapped.Parameters.Properties["raw"].Kind);
        var clarification = tools.Single(tool => tool.Name == "question");
        Assert.True(clarification.Parameters.IsQuestion);
        Assert.Equal(ToolEffect.Interaction, clarification.Effect);

        await client.GetResponseAsync(Messages(), new ChatOptions { Tools = new List<AITool> { read }, ToolMode = ChatToolMode.None });
        Assert.Empty(transport.Requests[1].Tools);
    }

    [Fact]
    public async Task NativeToolCallsAndUsageMapBackToFunctionCallContent()
    {
        var transport = new FakeTransport
        {
            Send = (_, _) => Task.FromResult<AgentModelReply>(
                Completed("Reading.", 7, 3, new ToolCall("call_1", "read_file", "{\"path\":\"a.txt\"}"))),
        };
        using var client = Client(transport);

        var response = await client.GetResponseAsync(Messages(), ToolOptions(ReadFile()));

        Assert.Equal(ChatFinishReason.ToolCalls, response.FinishReason);
        Assert.Equal("Reading.", response.Text);
        Assert.Equal(RunId, response.ResponseId);
        var message = Assert.Single(response.Messages);
        Assert.Equal(ChatRole.Assistant, message.Role);
        var call = Assert.Single(message.Contents.OfType<FunctionCallContent>());
        Assert.Equal("call_1", call.CallId);
        Assert.Equal("read_file", call.Name);
        Assert.Equal("a.txt", Assert.IsType<JsonElement>(call.Arguments!["path"]).GetString());
        Assert.Equal(7L, response.Usage!.InputTokenCount);
        Assert.Equal(3L, response.Usage.OutputTokenCount);
        Assert.Equal(10L, response.Usage.TotalTokenCount);
        Assert.Single(transport.Requests);
    }

    [Fact]
    public async Task StreamingProjectsOneValidatedReplyIntoBoundedOrderedUpdates()
    {
        var transport = new FakeTransport
        {
            Send = (_, _) => Task.FromResult<AgentModelReply>(
                Completed("Hello world.", 3, 2, new ToolCall("call_1", "read_file", "{\"path\":\"a.txt\"}"))),
        };
        using var client = Client(transport, chunk: 4);

        var updates = await Collect(client.GetStreamingResponseAsync(Messages(), ToolOptions(ReadFile())));

        var contents = updates.SelectMany(update => update.Contents).ToArray();
        var chunks = contents.OfType<TextContent>().ToArray();
        Assert.Equal("Hello world.", string.Concat(chunks.Select(chunk => chunk.Text ?? string.Empty)));
        Assert.All(chunks, chunk => Assert.True((chunk.Text ?? string.Empty).Length <= 4));
        var call = Assert.Single(contents.OfType<FunctionCallContent>());
        Assert.Equal("call_1", call.CallId);
        var usage = Assert.Single(contents.OfType<UsageContent>());
        Assert.Equal(3L, usage.Details.InputTokenCount);
        Assert.Equal(2L, usage.Details.OutputTokenCount);
        Assert.Equal(ChatFinishReason.ToolCalls, updates[^1].FinishReason);
        Assert.True(updates[0].Role == ChatRole.Assistant);
        Assert.All(updates, update => Assert.Equal(RunId, update.MessageId));
        Assert.Single(transport.Requests);
    }

    [Fact]
    public async Task CancellationReachesTheTransportExactlyOnce()
    {
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var transport = new FakeTransport
        {
            Send = async (_, token) => { entered.SetResult(); await Task.Delay(Timeout.Infinite, token); throw new InvalidOperationException(); },
        };
        using var client = Client(transport);
        using var cancel = new CancellationTokenSource();

        var pending = client.GetResponseAsync(Messages(), null, cancel.Token);
        await entered.Task;
        cancel.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Single(transport.Requests);
    }

    [Fact]
    public async Task AlreadyCancelledRequestNeverReachesTheTransport()
    {
        var transport = new FakeTransport();
        using var client = Client(transport);
        using var cancel = new CancellationTokenSource();
        cancel.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => client.GetResponseAsync(Messages(), null, cancel.Token));

        Assert.Empty(transport.Requests);
    }

    [Fact]
    public async Task MalformedRepliesAreRejectedWithoutRetry()
    {
        var usage = new TokenUsage(5, 2);
        var call = new ToolCall("call_1", "read_file", "{\"path\":\"a.txt\"}");
        var variants = new (string Label, AgentModelReply Reply)[]
        {
            ("null text", new AgentModelReply.Completed(null!, usage, Array.Empty<ToolCall>())),
            ("null calls", new AgentModelReply.Completed("Answer.", usage, null!)),
            ("negative usage", new AgentModelReply.Completed("Answer.", new TokenUsage(-1, 2), Array.Empty<ToolCall>())),
            ("empty usage", new AgentModelReply.Completed("Answer.", new TokenUsage(0, 0), Array.Empty<ToolCall>())),
            ("answer with call", new AgentModelReply.Completed("Answer.", usage, new[] { call })),
            ("tool reason without call", new AgentModelReply.Completed("Answer.", usage, Array.Empty<ToolCall>(), AgentFinishReason.ToolCalls)),
            ("duplicate call", new AgentModelReply.Completed("Answer.", usage,
                new[] { call, call with { ArgumentsJson = "{\"path\":\"b.txt\"}" } }, AgentFinishReason.ToolCalls)),
            ("unknown tool", new AgentModelReply.Completed("Answer.", usage,
                new[] { call with { Name = "write_file" } }, AgentFinishReason.ToolCalls)),
            ("invalid arguments", new AgentModelReply.Completed("Answer.", usage,
                new[] { call with { ArgumentsJson = "{\"line\":1}" } }, AgentFinishReason.ToolCalls)),
            ("invalid call id", new AgentModelReply.Completed("Answer.", usage,
                new[] { call with { Id = "bad id" } }, AgentFinishReason.ToolCalls)),
            ("too many calls", new AgentModelReply.Completed("Answer.", usage,
                Enumerable.Range(0, 9).Select(index => new ToolCall($"call_{index}", "read_file", "{\"path\":\"a.txt\"}")).ToArray(),
                AgentFinishReason.ToolCalls)),
            ("wrong version", new AgentModelReply.Completed("Answer.", usage, Array.Empty<ToolCall>(), AgentFinishReason.Answer, Version: 2)),
            ("invalid run id", new AgentModelReply.Completed("Answer.", usage, Array.Empty<ToolCall>()) { RunId = "run-1" }),
            ("oversized text", new AgentModelReply.Completed(new string('x', 32_769), usage, Array.Empty<ToolCall>())),
        };
        foreach (var (label, reply) in variants)
        {
            var transport = new FakeTransport { Send = (_, _) => Task.FromResult(reply) };
            using var client = Client(transport);
            var error = await Assert.ThrowsAsync<InvalidDataException>(() => client.GetResponseAsync(Messages(), ToolOptions(ReadFile())));
            Assert.False(string.IsNullOrWhiteSpace(error.Message), label);
            Assert.Single(transport.Requests);
        }
    }

    [Fact]
    public async Task StreamingRejectsAMalformedReplyBeforeYieldingAnyUpdate()
    {
        var transport = new FakeTransport
        {
            Send = (_, _) => Task.FromResult<AgentModelReply>(
                new AgentModelReply.Completed("Answer.", new TokenUsage(1, 1), Array.Empty<ToolCall>(), AgentFinishReason.ToolCalls)),
        };
        using var client = Client(transport);
        var updates = new List<ChatResponseUpdate>();

        await Assert.ThrowsAsync<InvalidDataException>(async () =>
        {
            await foreach (var update in client.GetStreamingResponseAsync(Messages())) updates.Add(update);
        });

        Assert.Empty(updates);
        Assert.Single(transport.Requests);
    }

    [Fact]
    public async Task RefusalSurfacesAsATypedExceptionWithoutRetry()
    {
        var transport = new FakeTransport
        {
            Send = (_, _) => Task.FromResult<AgentModelReply>(new AgentModelReply.Refused(ApiError.OutOfFunds, "No funds.")),
        };
        using var client = Client(transport);

        var error = await Assert.ThrowsAsync<FilspressoChatException>(() => client.GetResponseAsync(Messages()));

        Assert.Equal(ApiError.OutOfFunds, error.Error);
        Assert.Equal("No funds.", error.Message);
        Assert.Single(transport.Requests);
    }

    [Fact]
    public async Task UnsupportedOptionsAndToolModesAreRejectedBeforeAnyRequest()
    {
        var transport = new FakeTransport();
        using var client = Client(transport);

        await Assert.ThrowsAsync<NotSupportedException>(() => client.GetResponseAsync(Messages(), new ChatOptions { TopP = 0.5f }));
        await Assert.ThrowsAsync<NotSupportedException>(() => client.GetResponseAsync(Messages(),
            new ChatOptions { StopSequences = new List<string> { "stop" } }));
        await Assert.ThrowsAsync<NotSupportedException>(() => client.GetResponseAsync(Messages(),
            new ChatOptions { Tools = new List<AITool> { ReadFile() }, ToolMode = ChatToolMode.RequireAny }));
        await Assert.ThrowsAsync<NotSupportedException>(() => client.GetResponseAsync(Messages(),
            new ChatOptions { AdditionalProperties = new AdditionalPropertiesDictionary { ["unknown"] = true } }));

        Assert.Empty(transport.Requests);
    }

    [Fact]
    public async Task InvalidTranscriptShapesAreRejectedBeforeAnyRequest()
    {
        var transport = new FakeTransport();
        using var client = Client(transport);
        var unmatchedCall = new ChatMessage(ChatRole.Assistant,
            new List<AIContent> { new FunctionCallContent("call_1", "read_file", new Dictionary<string, object?> { ["path"] = "a.txt" }) });

        await Assert.ThrowsAsync<NotSupportedException>(() => client.GetResponseAsync(new[] { unmatchedCall }));
        await Assert.ThrowsAsync<InvalidDataException>(() => client.GetResponseAsync(new[]
        {
            new ChatMessage(ChatRole.User, "Read."), unmatchedCall,
        }, ToolOptions(ReadFile())));
        await Assert.ThrowsAsync<NotSupportedException>(() => client.GetResponseAsync(new[]
        {
            new ChatMessage(ChatRole.User, "Image."),
            new ChatMessage(ChatRole.User, new List<AIContent> { new TextContent("System after user.") }) { Role = ChatRole.System },
        }));

        Assert.Empty(transport.Requests);
    }

    [Fact]
    public void MetadataIsExposedThroughGetService()
    {
        using var client = Client(new FakeTransport());
        var metadata = Assert.IsType<ChatClientMetadata>(client.GetService(typeof(ChatClientMetadata)));
        Assert.Equal("Filspresso", metadata.ProviderName);
        Assert.Equal(Model, metadata.DefaultModelId);
        Assert.Same(client, client.GetService(typeof(IChatClient)));
        Assert.Null(client.GetService(typeof(IChatClient), "other"));
    }
}
