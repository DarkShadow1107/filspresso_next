using System;
using System.Threading;
using System.Threading.Tasks;
using Filspresso.Core.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Filspresso.App;

/// <summary>Read-only system notices. No model, executor or account data is touched here.</summary>
public sealed partial class NoticesPage : UserControl, IDisposable
{
    private readonly AppServices _services;
    private CancellationTokenSource? _request;
    private bool _disposed;

    public event RoutedEventHandler? BackRequested;

    public NoticesPage(AppServices services)
    {
        _services = services;
        InitializeComponent();
    }

    public async Task RefreshAsync()
    {
        if (_disposed) return;
        _request?.Cancel();
        using var request = new CancellationTokenSource();
        _request = request;
        Status.Text = "Loading notices…";
        NoticesList.ItemsSource = null;
        try
        {
            var result = await _services.GetNoticesAsync(request.Token);
            if (_disposed || request.IsCancellationRequested || !ReferenceEquals(_request, request)) return;
            if (!result.Ok || result.Value is null)
            {
                Status.Text = result.Message;
                return;
            }
            NoticesList.ItemsSource = result.Value;
            Status.Text = result.Value.Count == 0 ? "There are no notices right now." : "All notices are shown, newest last.";
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested) { }
        finally
        {
            if (ReferenceEquals(_request, request)) _request = null;
        }
    }

    private void OnRefresh(object sender, RoutedEventArgs args) => _ = RefreshAsync();
    private void OnBack(object sender, RoutedEventArgs args) => BackRequested?.Invoke(this, args);

    public void Dispose()
    {
        _disposed = true;
        _request?.Cancel();
        _request?.Dispose();
        _request = null;
    }
}
