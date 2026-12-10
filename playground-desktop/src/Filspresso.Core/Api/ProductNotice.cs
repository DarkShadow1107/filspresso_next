using System;
using System.Text.Json.Serialization;

namespace Filspresso.Core.Api;

/// <summary>A system-wide product announcement. It is not account data and has no read state.</summary>
public sealed record ProductNotice
{
    [JsonPropertyName("id")] public string Id { get; init; } = string.Empty;
    [JsonPropertyName("title")] public string Title { get; init; } = string.Empty;
    [JsonPropertyName("body")] public string Body { get; init; } = string.Empty;
    [JsonPropertyName("publishedAt")] public DateTimeOffset PublishedAt { get; init; }
    [JsonPropertyName("status")] public string Status { get; init; } = "notice";

    public string PublishedLabel => PublishedAt.ToString("d MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture);

    public bool IsValid => Id.Length is > 0 and <= 80 && Title.Length is > 0 and <= 160 &&
        Body.Length is > 0 and <= 4000 && PublishedAt != default && (Status == "notice" || Status == "complete");
}
