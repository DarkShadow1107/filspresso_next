using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using Filspresso.Core.Api;
using Microsoft.Extensions.AI;

namespace Filspresso.Harness;

/// <summary>The native agent refused or could not complete a chat request.</summary>
public sealed class FilspressoChatException : Exception
{
    public FilspressoChatException(ApiError error, string message) : base(message) => Error = error;

    public FilspressoChatException(ApiError error, string message, Exception inner) : base(message, inner) =>
        Error = error;

    /// <summary>What the server refused, in the same terms the UI already handles.</summary>
    public ApiError Error { get; }
}

/// <summary>
/// A Microsoft.Extensions.AI <see cref="IChatClient"/> over the native agent transport.
/// </summary>
/// <remarks>
/// This is a transport abstraction only. It maps messages, options and tool declarations
/// onto the native request contract and maps the validated reply back; it does not plan,
/// execute tools, ask for consent or bypass the sandbox. One call to the model transport is
/// made per request, with no retry, exactly like <see cref="NativeAgentTransport"/>.
/// <para>
/// Streaming is a projection of one complete, validated native turn: the native protocol
/// answers a turn as a whole, so text is yielded in bounded chunks and tool calls and usage
/// follow it. It is not incremental network streaming, and the projection never invents
/// content the complete reply did not contain.
/// </para>
/// <para>
/// The transport is caller-owned and is not disposed with this client.
/// </para>
/// </remarks>
public sealed class FilspressoChatClient : IChatClient
{
    private readonly INativeAgentModelTransport _transport;
    private readonly string? _defaultModelId;
    private readonly AgentMode _mode;
    private readonly int _maxTextChunkCharacters;
    private readonly ChatClientMetadata _metadata;

    public FilspressoChatClient(INativeAgentModelTransport transport, string? defaultModelId = null,
        AgentMode mode = AgentMode.Plan, int maxTextChunkCharacters = 4096)
    {
        ArgumentNullException.ThrowIfNull(transport);
        if (!Enum.IsDefined(mode)) throw new ArgumentOutOfRangeException(nameof(mode));
        if (maxTextChunkCharacters is < 2 or > 32_768) throw new ArgumentOutOfRangeException(nameof(maxTextChunkCharacters));
        if (defaultModelId is { Length: > 128 } || defaultModelId is { Length: 0 })
            throw new ArgumentException("The default model id must be between 1 and 128 characters.", nameof(defaultModelId));
        _transport = transport;
        _defaultModelId = defaultModelId;
        _mode = mode;
        _maxTextChunkCharacters = maxTextChunkCharacters;
        _metadata = new ChatClientMetadata(providerName: "Filspresso", defaultModelId: defaultModelId);
    }

    public async Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var request = FilspressoChatMapping.ToAgentModelRequest(messages, options, _defaultModelId, _mode);
        cancellationToken.ThrowIfCancellationRequested();
        var reply = await _transport.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return FilspressoChatMapping.ToChatResponse(reply, request);
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
        ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var request = FilspressoChatMapping.ToAgentModelRequest(messages, options, _defaultModelId, _mode);
        cancellationToken.ThrowIfCancellationRequested();
        var reply = await _transport.SendAsync(request, cancellationToken).ConfigureAwait(false);
        // Validate the whole reply before the first update: a malformed or refused turn
        // must never look like a partially successful stream.
        var completed = FilspressoChatMapping.ValidateReply(reply, request);
        foreach (var update in FilspressoChatMapping.ToChatResponseUpdates(completed, request, _maxTextChunkCharacters))
        {
            cancellationToken.ThrowIfCancellationRequested();
            yield return update;
        }
    }

    public object? GetService(Type serviceType, object? serviceKey = null)
    {
        ArgumentNullException.ThrowIfNull(serviceType);
        if (serviceKey is not null) return null;
        if (serviceType == typeof(ChatClientMetadata)) return _metadata;
        return serviceType.IsInstanceOfType(this) ? this : null;
    }

    public void Dispose()
    {
        // The transport is owned by the caller, which may also use it for the agent loop.
    }
}

public static class NativeAgentChatClientExtensions
{
    /// <summary>Wraps the transport in the Microsoft.Extensions.AI chat-client abstraction.</summary>
    public static FilspressoChatClient AsChatClient(this INativeAgentModelTransport transport,
        string? defaultModelId = null, AgentMode mode = AgentMode.Plan, int maxTextChunkCharacters = 4096) =>
        new(transport, defaultModelId, mode, maxTextChunkCharacters);
}
