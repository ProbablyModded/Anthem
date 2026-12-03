import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import { Clock, Database, Download, FileSpreadsheet, KeyRound, MonitorPlay, Palette, Server, ShieldCheck, Upload } from 'lucide-react';
import { FONT_STACKS, setThemeOverrides, THEMES } from '@anthem/shared';
import type { ThemeOverrides } from '@anthem/shared';
import { api, formatDate, formatDateTime } from '../api';
import { PageHeader } from '../components/Shell';
import { SongImportSettings } from '../components/SongImportSettings';
import { PlanningCenterPanel } from '../components/PlanningCenterPanel';
import { Field, Spinner, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { invalidateFontCache } from '../fonts';

export function SettingsPage() {
  const { user, refresh } = useAuth();
  const { notify } = useToast();
  const [churchName, setChurchName] = useState('');
  const [defaultServiceTime, setDefaultServiceTime] = useState('10:30');
  const [requireSignoff, setRequireSignoff] = useState(false);
  const [liveSync, setLiveSync] = useState(true);
  const [savingServiceDefaults, setSavingServiceDefaults] = useState(false);
  const [themes, setThemes] = useState<ThemeOverrides>({});
  const [loading, setLoading] = useState(true);
  const [savingName, setSavingName] = useState(false);
  const [savingThemes, setSavingThemes] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [twoFactorSecret, setTwoFactorSecret] = useState('');
  const [twoFactorUri, setTwoFactorUri] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);
  const [reportFrom, setReportFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [reportTo, setReportTo] = useState(`${new Date().getFullYear()}-12-31`);
  const [reportRows, setReportRows] = useState<
    Array<{ serviceDate: string; serviceTitle: string; title: string; author: string; ccli: string; usedAt: string }>
  >([]);
  const [reportTotals, setReportTotals] = useState({ uses: 0, songs: 0 });
  const [reportLoading, setReportLoading] = useState(false);
  const [reportLoaded, setReportLoaded] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [audit, setAudit] = useState<
    Array<{ id: string; userName: string; method: string; path: string; status: number; createdAt: string }>
  >([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [apiTokens, setApiTokens] = useState<
    Array<{ id: string; name: string; role: string; createdAt: string; lastUsedAt: string | null }>
  >([]);
  const [tokenName, setTokenName] = useState('');
  const [tokenRole, setTokenRole] = useState('viewer');
  const [newToken, setNewToken] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const [webhooks, setWebhooks] = useState<
    Array<{ id: string; name: string; url: string; events: string[]; enabled: boolean; createdAt: string }>
  >([]);
  const [webhookName, setWebhookName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookEvents, setWebhookEvents] = useState('service.published,service.updated,media.uploaded');
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookTest, setWebhookTest] = useState('');
  const [customFonts, setCustomFonts] = useState<Array<{ id: string; name: string; filename: string }>>([]);
  const [fontBusy, setFontBusy] = useState(false);
  const [podcastEpisodes, setPodcastEpisodes] = useState<
    Array<{ id: string; mediaId: string; title: string; description: string; serviceDate: string; published: boolean; duration: number; size: number }>
  >([]);
  const [podcastFeedUrl, setPodcastFeedUrl] = useState('');
  const [podcastMedia, setPodcastMedia] = useState<Array<{ id: string; originalName: string; duration: number }>>([]);
  const [podcastMediaId, setPodcastMediaId] = useState('');
  const [podcastTitle, setPodcastTitle] = useState('');
  const [podcastDescription, setPodcastDescription] = useState('');
  const [podcastDate, setPodcastDate] = useState(new Date().toISOString().slice(0, 10));
  const [podcastBusy, setPodcastBusy] = useState(false);
  const [spotifyStatus, setSpotifyStatus] = useState<{
    configured: boolean;
    connected: boolean;
    user: string;
    redirectUri: string;
    deviceId: string;
    deviceName: string;
  } | null>(null);
  const [spotifyDevices, setSpotifyDevices] = useState<Array<{ id: string; name: string; active: boolean }>>([]);
  const [spotifyClientId, setSpotifyClientId] = useState('');
  const [spotifyClientSecret, setSpotifyClientSecret] = useState('');
  const [spotifyBusy, setSpotifyBusy] = useState(false);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const [cloudUrl, setCloudUrl] = useState('');
  const [cloudToken, setCloudToken] = useState('');
  const [cloudTokenSet, setCloudTokenSet] = useState(false);
  const [cloudLastSyncAt, setCloudLastSyncAt] = useState('');
  const [cloudServices, setCloudServices] = useState<Array<{ id: string; title: string; serviceDate: string; publishedVersion: number | null }>>([]);
  const [cloudServiceId, setCloudServiceId] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [monitoring, setMonitoring] = useState<{
    uptimeSeconds: number;
    memory: { rss: number; heapUsed: number; heapTotal: number; external: number };
    storage: { databaseBytes: number; mediaBytes: number; dataDir: string };
    counts: Record<string, number>;
    recentAudit: Array<{ userName: string; method: string; path: string; status: number; createdAt: string }>;
  } | null>(null);
  const restoreRef = useRef<HTMLInputElement | null>(null);
  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    api<{ settings: { churchName: string; themes?: ThemeOverrides; defaultServiceTime?: string; requireSignoff?: boolean; liveSync?: boolean } }>('/api/settings')
      .then((data) => {
        setChurchName(data.settings.churchName);
        setDefaultServiceTime(data.settings.defaultServiceTime || '10:30');
        setRequireSignoff(Boolean(data.settings.requireSignoff));
        setLiveSync(data.settings.liveSync !== false);
        setThemes(data.settings.themes ?? {});
        setThemeOverrides(data.settings.themes ?? {});
      })
      .catch((error) => notify(error.message, 'error'))
      .finally(() => setLoading(false));
  }, [notify]);

  useEffect(() => {
    api<{ enabled: boolean }>('/api/auth/2fa/status')
      .then((data) => setTwoFactorEnabled(data.enabled))
      .catch(() => undefined);
    api<{ fonts: Array<{ id: string; name: string; filename: string }> }>('/api/fonts')
      .then((data) => setCustomFonts(data.fonts))
      .catch(() => undefined);
    loadPodcast();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadPodcast = async () => {
    try {
      const [podcast, media] = await Promise.all([
        api<{ episodes: typeof podcastEpisodes; feedUrl: string }>('/api/podcast'),
        api<{ media: Array<{ id: string; originalName: string; kind: string; duration: number }> }>('/api/media'),
      ]);
      setPodcastEpisodes(podcast.episodes);
      setPodcastFeedUrl(podcast.feedUrl);
      setPodcastMedia(media.media.filter((item) => item.kind === 'audio'));
    } catch {
      // Podcast tools are optional; the rest of Settings still works.
    }
  };

  const loadSpotify = async () => {
    try {
      const status = await api<typeof spotifyStatus>('/api/spotify/status');
      setSpotifyStatus(status);
      if (status?.connected) {
        const [devices] = await Promise.all([
          api<{ devices: typeof spotifyDevices }>('/api/spotify/devices').catch(() => ({ devices: [] })),
        ]);
        setSpotifyDevices(devices.devices);
      }
    } catch {
      // Spotify is optional.
    }
  };

  const saveSpotifyConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setSpotifyBusy(true);
    try {
      await api('/api/spotify/config', {
        method: 'PUT',
        body: { clientId: spotifyClientId, clientSecret: spotifyClientSecret },
      });
      setSpotifyClientId('');
      setSpotifyClientSecret('');
      await loadSpotify();
      notify('Spotify app credentials saved.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save Spotify credentials.', 'error');
    } finally {
      setSpotifyBusy(false);
    }
  };

  const connectSpotify = async () => {
    try {
      const data = await api<{ url: string }>('/api/spotify/connect');
      window.location.href = data.url;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not start Spotify sign-in.', 'error');
    }
  };

  const disconnectSpotify = async () => {
    if (!window.confirm('Disconnect Spotify from Anthem?')) return;
    await api('/api/spotify/disconnect', { method: 'POST' }).catch(() => undefined);
    await loadSpotify();
  };

  const saveSpotifyDevice = async (id: string) => {
    const device = spotifyDevices.find((entry) => entry.id === id);
    await api('/api/spotify/device', {
      method: 'PUT',
      body: { id, name: device?.name ?? '' },
    }).catch(() => undefined);
    setSpotifyStatus((current) => (current ? { ...current, deviceId: id, deviceName: device?.name ?? '' } : current));
    notify('Spotify playback device saved.', 'success');
  };

  useEffect(() => {
    void loadSpotify();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createEpisode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!podcastMediaId) return;
    setPodcastBusy(true);
    try {
      await api('/api/podcast', {
        method: 'POST',
        body: {
          mediaId: podcastMediaId,
          title: podcastTitle,
          description: podcastDescription,
          serviceDate: podcastDate,
          published: true,
        },
      });
      setPodcastTitle('');
      setPodcastDescription('');
      setPodcastMediaId('');
      await loadPodcast();
      notify('Podcast episode published.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not publish the episode.', 'error');
    } finally {
      setPodcastBusy(false);
    }
  };

  const toggleEpisode = async (episode: (typeof podcastEpisodes)[number]) => {
    await api(`/api/podcast/${episode.id}`, { method: 'PATCH', body: { published: !episode.published } }).catch(
      () => undefined,
    );
    await loadPodcast();
  };

  const removeEpisode = async (id: string) => {
    if (!window.confirm('Remove this episode from the podcast feed?')) return;
    await api(`/api/podcast/${id}`, { method: 'DELETE' }).catch(() => undefined);
    await loadPodcast();
  };

  const uploadFont = async (file: File) => {
    setFontBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      await api('/api/fonts', { method: 'POST', body: form });
      invalidateFontCache();
      const data = await api<{ fonts: typeof customFonts }>('/api/fonts');
      setCustomFonts(data.fonts);
      notify('Font uploaded. It is available in the slide designer.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not upload the font.', 'error');
    } finally {
      setFontBusy(false);
      if (fontInputRef.current) fontInputRef.current.value = '';
    }
  };

  const removeFont = async (id: string) => {
    if (!window.confirm('Remove this font? Slides using it will fall back to the next font.')) return;
    try {
      await api(`/api/fonts/${id}`, { method: 'DELETE' });
      invalidateFontCache();
      setCustomFonts((current) => current.filter((font) => font.id !== id));
      notify('Font removed.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not remove the font.', 'error');
    }
  };

  const startTwoFactor = async () => {
    setTwoFactorBusy(true);
    try {
      const data = await api<{ enabled: boolean; secret?: string; otpauth?: string }>('/api/auth/2fa/setup', {
        method: 'POST',
      });
      if (data.enabled) {
        setTwoFactorEnabled(true);
      } else {
        setTwoFactorSecret(data.secret ?? '');
        setTwoFactorUri(data.otpauth ?? '');
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not start two-factor setup.', 'error');
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const enableTwoFactor = async (event: React.FormEvent) => {
    event.preventDefault();
    setTwoFactorBusy(true);
    try {
      await api('/api/auth/2fa/enable', { method: 'POST', body: { code: twoFactorCode } });
      setTwoFactorEnabled(true);
      setTwoFactorSecret('');
      setTwoFactorUri('');
      setTwoFactorCode('');
      notify('Two-factor authentication enabled.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not enable two-factor authentication.', 'error');
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const disableTwoFactor = async (event: React.FormEvent) => {
    event.preventDefault();
    setTwoFactorBusy(true);
    try {
      await api('/api/auth/2fa/disable', { method: 'POST', body: { password: twoFactorPassword } });
      setTwoFactorEnabled(false);
      setTwoFactorPassword('');
      notify('Two-factor authentication disabled.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not disable two-factor authentication.', 'error');
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingName(true);
    try {
      await api('/api/settings', { method: 'PUT', body: { churchName } });
      notify('Church name saved.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save settings.', 'error');
    } finally {
      setSavingName(false);
    }
  };

  const saveServiceDefaults = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingServiceDefaults(true);
    try {
      await api('/api/settings', { method: 'PUT', body: { defaultServiceTime, requireSignoff, liveSync } });
      notify('Service settings saved.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save service settings.', 'error');
    } finally {
      setSavingServiceDefaults(false);
    }
  };

  const saveThemes = async () => {
    setSavingThemes(true);
    try {
      const data = await api<{ settings: { themes: ThemeOverrides } }>('/api/settings', {
        method: 'PUT',
        body: { themes },
      });
      setThemes(data.settings.themes);
      setThemeOverrides(data.settings.themes);
      notify('Slide themes saved. New song and scripture slides will use them.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save slide themes.', 'error');
    } finally {
      setSavingThemes(false);
    }
  };

  const updateTheme = (themeId: string, key: keyof NonNullable<ThemeOverrides[string]>, value: string) => {
    setThemes((current) => ({
      ...current,
      [themeId]: { ...(current[themeId] ?? {}), [key]: value },
    }));
  };

  const resetTheme = (themeId: string) => {
    setThemes((current) => {
      const next = { ...current };
      delete next[themeId];
      return next;
    });
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      notify('The new passwords do not match.', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refresh();
      notify('Password changed. Other devices were signed out.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not change the password.', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const downloadBackup = async () => {
    setBackupBusy(true);
    try {
      const response = await fetch('/api/admin/backup', { credentials: 'include' });
      if (!response.ok) throw new Error(`Backup failed (${response.status}).`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `anthem-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      link.click();
      URL.revokeObjectURL(url);
      notify('Backup downloaded. Store it somewhere safe.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not download a backup.', 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const downloadDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      const response = await fetch('/api/admin/diagnostics', { credentials: 'include' });
      if (!response.ok) throw new Error(`Diagnostics failed (${response.status}).`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `anthem-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      notify('Diagnostics downloaded.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not download diagnostics.', 'error');
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const restoreBackup = async (file: File) => {
    if (!window.confirm('Upload this backup for restore? It will be applied the next time the Anthem server restarts.')) {
      return;
    }
    setRestoreBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await api<{ message: string }>('/api/admin/restore', { method: 'POST', body: form });
      notify(data.message || 'Backup uploaded. Restart the server to apply it.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not upload that backup.', 'error');
    } finally {
      setRestoreBusy(false);
    }
  };

  const loadAudit = async () => {
    if (!isAdmin) return;
    setAuditLoading(true);
    try {
      const data = await api<{ entries: typeof audit }>('/api/admin/audit?limit=200');
      setAudit(data.entries);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load the audit log.', 'error');
    } finally {
      setAuditLoading(false);
    }
  };

  const clearAudit = async () => {
    if (!window.confirm('Clear the audit log? This cannot be undone.')) return;
    try {
      await api('/api/admin/audit', { method: 'DELETE' });
      setAudit([]);
      notify('Audit log cleared.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not clear the audit log.', 'error');
    }
  };

  const loadAdminTools = async () => {
    if (!isAdmin) return;
    await Promise.all([
      api<{ tokens: typeof apiTokens }>('/api/admin/api-tokens')
        .then((data) => setApiTokens(data.tokens))
        .catch(() => undefined),
      api<{ webhooks: typeof webhooks }>('/api/admin/webhooks')
        .then((data) => setWebhooks(data.webhooks))
        .catch(() => undefined),
      api<typeof monitoring>('/api/admin/monitoring')
        .then((data) => setMonitoring(data))
        .catch(() => undefined),
      api<{ url: string; tokenSet: boolean; lastSyncAt: string }>('/api/sync/settings')
        .then((data) => {
          setCloudUrl(data.url);
          setCloudTokenSet(data.tokenSet);
          setCloudLastSyncAt(data.lastSyncAt);
        })
        .catch(() => undefined),
      api<{ services: Array<{ id: string; title: string; serviceDate: string; publishedVersion: number | null }> }>('/api/services')
        .then((data) => {
          setCloudServices(data.services);
          setCloudServiceId((current) => current || data.services.find((service) => service.publishedVersion)?.id || '');
        })
        .catch(() => undefined),
    ]);
  };

  const saveCloudSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    setCloudBusy(true);
    try {
      const data = await api<{ tokenSet: boolean }>('/api/sync/settings', {
        method: 'PUT',
        body: { url: cloudUrl, ...(cloudToken ? { token: cloudToken } : {}) },
      });
      setCloudTokenSet(data.tokenSet);
      setCloudToken('');
      notify('Cloud sync settings saved.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save cloud sync settings.', 'error');
    } finally {
      setCloudBusy(false);
    }
  };

  const pushCloud = async () => {
    if (!cloudServiceId) return;
    setCloudBusy(true);
    try {
      const data = await api<{ remote?: { items?: number; media?: number } }>('/api/sync/push', {
        method: 'POST',
        body: { serviceId: cloudServiceId },
      });
      setCloudLastSyncAt(new Date().toISOString());
      notify(`Service synced to the remote server (${data.remote?.items ?? 0} items).`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Cloud sync failed.', 'error');
    } finally {
      setCloudBusy(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void loadAudit();
      void loadAdminTools();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  const createToken = async (event: React.FormEvent) => {
    event.preventDefault();
    setTokenBusy(true);
    try {
      const data = await api<{ token: string; id: string; name: string; role: string }>('/api/admin/api-tokens', {
        method: 'POST',
        body: { name: tokenName, role: tokenRole },
      });
      setNewToken(data.token);
      setTokenName('');
      await loadAdminTools();
      notify('API token created. Copy it now; it is shown once.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create the API token.', 'error');
    } finally {
      setTokenBusy(false);
    }
  };

  const removeToken = async (id: string) => {
    if (!window.confirm('Revoke this API token?')) return;
    await api(`/api/admin/api-tokens/${id}`, { method: 'DELETE' }).catch(() => undefined);
    await loadAdminTools();
  };

  const createWebhook = async (event: React.FormEvent) => {
    event.preventDefault();
    setWebhookBusy(true);
    try {
      await api('/api/admin/webhooks', {
        method: 'POST',
        body: {
          name: webhookName,
          url: webhookUrl,
          secret: webhookSecret,
          events: webhookEvents.split(',').map((value) => value.trim()).filter(Boolean),
        },
      });
      setWebhookName('');
      setWebhookUrl('');
      setWebhookSecret('');
      await loadAdminTools();
      notify('Webhook created.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create the webhook.', 'error');
    } finally {
      setWebhookBusy(false);
    }
  };

  const toggleWebhook = async (webhook: (typeof webhooks)[number]) => {
    await api(`/api/admin/webhooks/${webhook.id}`, { method: 'PATCH', body: { enabled: !webhook.enabled } }).catch(
      () => undefined,
    );
    await loadAdminTools();
  };

  const testWebhook = async (id: string) => {
    setWebhookTest('Testing…');
    try {
      const data = await api<{ ok: boolean; status: number }>(`/api/admin/webhooks/${id}/test`, { method: 'POST' });
      setWebhookTest(data.ok ? `Delivered (${data.status})` : `Rejected (${data.status})`);
    } catch (error) {
      setWebhookTest(error instanceof Error ? error.message : 'Webhook test failed.');
    }
  };

  const removeWebhook = async (id: string) => {
    if (!window.confirm('Delete this webhook?')) return;
    await api(`/api/admin/webhooks/${id}`, { method: 'DELETE' }).catch(() => undefined);
    await loadAdminTools();
  };

  const loadReport = async () => {
    setReportLoading(true);
    try {
      const data = await api<{
        rows: Array<{ serviceDate: string; serviceTitle: string; title: string; author: string; ccli: string; usedAt: string }>;
        totals: { uses: number; songs: number };
      }>(`/api/reports/ccli?from=${encodeURIComponent(reportFrom)}&to=${encodeURIComponent(reportTo)}`);
      setReportRows(data.rows);
      setReportTotals(data.totals);
      setReportLoaded(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load the CCLI report.', 'error');
    } finally {
      setReportLoading(false);
    }
  };

  const downloadReport = async () => {
    try {
      const response = await fetch(
        `/api/reports/ccli?format=csv&from=${encodeURIComponent(reportFrom)}&to=${encodeURIComponent(reportTo)}`,
        { credentials: 'include' },
      );
      if (!response.ok) throw new Error(`Download failed (${response.status}).`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `anthem-ccli-${reportFrom}-to-${reportTo}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not download the report.', 'error');
    }
  };

  useEffect(() => {
    void loadReport();
    // Run once with the current year range.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return <div className="page"><Spinner label="Loading settings…" /></div>;

  return (
    <div className="page settings-page">
      <PageHeader
        eyebrow="Administration"
        title="Settings"
        description="Your church, your server, your data. Anthem is designed to run on hardware you control."
      />

      <div className="settings-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Identity</span>
              <h2>Church</h2>
            </div>
            <ShieldCheck size={20} className="muted-icon" />
          </div>
          <form className="form-stack" onSubmit={saveName}>
            <Field label="Church name" hint="Shown in Anthem and on the sign-in screen.">
              <input
                value={churchName}
                onChange={(event) => setChurchName(event.target.value)}
                disabled={!isAdmin}
                required
              />
            </Field>
            {isAdmin ? (
              <button type="submit" className="button primary align-self-start" disabled={savingName}>
                {savingName ? 'Saving…' : 'Save church name'}
              </button>
            ) : (
              <p className="muted">Only administrators can change this.</p>
            )}
          </form>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Planning</span>
              <h2>Services</h2>
            </div>
            <Clock size={20} className="muted-icon" />
          </div>
          <form className="form-stack" onSubmit={saveServiceDefaults}>
            <Field label="Default service time" hint="New services start at this time. Existing services keep theirs.">
              <input
                type="time"
                value={defaultServiceTime}
                onChange={(event) => setDefaultServiceTime(event.target.value)}
                disabled={!isAdmin}
                required
              />
            </Field>
            <label className="toggle-row" title="When on, publishing needs a team sign-off made after the latest changes.">
              <span>
                Require sign-off for changes
                <small className="muted" style={{ display: 'block' }}>
                  When on, someone must approve a service after its latest changes before it can be published. When off,
                  sign-off is hidden and nothing needs approval.
                </small>
              </span>
              <input
                type="checkbox"
                checked={requireSignoff}
                onChange={(event) => setRequireSignoff(event.target.checked)}
                disabled={!isAdmin}
              />
            </label>
            <label className="toggle-row" title="When on, every saved change is published to presenters and band tablets automatically.">
              <span>
                Live sync (no Publish step)
                <small className="muted" style={{ display: 'block' }}>
                  When on, changes from the editor, the presenter and band tablets go out to every presenter and tablet a
                  moment after they are saved. A presenter that is live holds the update until it goes off air (or you
                  press Apply now). With sign-off required, changes still wait for approval.
                </small>
              </span>
              <input type="checkbox" checked={liveSync} onChange={(event) => setLiveSync(event.target.checked)} disabled={!isAdmin} />
            </label>
            {isAdmin ? (
              <button type="submit" className="button primary align-self-start" disabled={savingServiceDefaults}>
                {savingServiceDefaults ? 'Saving…' : 'Save service settings'}
              </button>
            ) : (
              <p className="muted">Only administrators can change this.</p>
            )}
          </form>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Account</span>
              <h2>Password</h2>
            </div>
            <KeyRound size={20} className="muted-icon" />
          </div>
          <form className="form-stack" onSubmit={changePassword}>
            <Field label="Current password">
              <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
            </Field>
            <Field label="New password" hint="At least 8 characters.">
              <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={8} />
            </Field>
            <Field label="Confirm new password">
              <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={8} />
            </Field>
            <button type="submit" className="button primary align-self-start" disabled={savingPassword}>
              {savingPassword ? 'Changing…' : 'Change password'}
            </button>
          </form>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Account</span>
              <h2>Two-factor authentication</h2>
            </div>
            <ShieldCheck size={20} className="muted-icon" />
          </div>
          {twoFactorEnabled ? (
            <form className="form-stack" onSubmit={disableTwoFactor}>
              <p className="muted">Authenticator codes are required when this account signs in.</p>
              <Field label="Confirm password to disable">
                <input
                  type="password"
                  value={twoFactorPassword}
                  onChange={(event) => setTwoFactorPassword(event.target.value)}
                  required
                />
              </Field>
              <button type="submit" className="button danger-ghost align-self-start" disabled={twoFactorBusy}>
                {twoFactorBusy ? 'Disabling…' : 'Disable two-factor'}
              </button>
            </form>
          ) : twoFactorSecret ? (
            <form className="form-stack" onSubmit={enableTwoFactor}>
              <p className="muted">
                Add this secret to your authenticator app, then enter the six-digit code. You can also open the
                <code>otpauth</code> link below.
              </p>
              <div className="reset-link-row">
                <input readOnly value={twoFactorSecret} />
                <a className="button small ghost" href={twoFactorUri}>Open link</a>
              </div>
              <Field label="Authenticator code">
                <input
                  value={twoFactorCode}
                  onChange={(event) => setTwoFactorCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  autoFocus
                />
              </Field>
              <button type="submit" className="button primary align-self-start" disabled={twoFactorBusy}>
                {twoFactorBusy ? 'Verifying…' : 'Enable two-factor'}
              </button>
            </form>
          ) : (
            <div className="form-stack">
              <p className="muted">Protect this account with a time-based authenticator code.</p>
              <button type="button" className="button ghost align-self-start" onClick={() => void startTwoFactor()} disabled={twoFactorBusy}>
                {twoFactorBusy ? 'Starting…' : 'Set up authenticator'}
              </button>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Deployment</span>
              <h2>Self-hosting</h2>
            </div>
            <Server size={20} className="muted-icon" />
          </div>
          <div className="settings-notes">
            <div className="note-row">
              <Database size={17} />
              <div>
                <strong>Backups</strong>
                <span>
                  Everything lives in the server's <code>data/</code> directory: SQLite, uploads, and transcoded media.
                  Download a consistent zip here, or copy that directory while the server is stopped.
                </span>
              </div>
            </div>
            {isAdmin ? (
              <div className="button-row">
                <button type="button" className="button ghost" onClick={() => void downloadBackup()} disabled={backupBusy}>
                  <Download size={15} /> {backupBusy ? 'Building backup…' : 'Download complete backup'}
                </button>
                <button type="button" className="button ghost" onClick={() => void downloadDiagnostics()} disabled={diagnosticsBusy}>
                  <Download size={15} /> {diagnosticsBusy ? 'Collecting…' : 'Download diagnostics'}
                </button>
                <input
                  ref={restoreRef}
                  type="file"
                  accept=".zip,application/zip"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void restoreBackup(file);
                    event.target.value = '';
                  }}
                />
                <button type="button" className="button ghost" onClick={() => restoreRef.current?.click()} disabled={restoreBusy}>
                  <Upload size={15} /> {restoreBusy ? 'Uploading…' : 'Restore from backup'}
                </button>
              </div>
            ) : null}
            <p className="muted">
              Restore uploads are validated and staged without touching live data. Restart the Anthem server to apply
              one; the previous database and media are kept in a timestamped backup folder.
            </p>
            <div className="note-row">
              <ShieldCheck size={17} />
              <div>
                <strong>Private by default</strong>
                <span>No cloud account, analytics, or third-party media service is required. Put the server behind HTTPS if it is reachable outside your network.</span>
              </div>
            </div>
            <div className="note-row">
              <MonitorPlay size={17} />
              <div>
                <strong>Presentation app</strong>
                <span>
                  The booth app runs separately from this website, keeps a local copy of the service, and can present
                  when the network is down. See the README for packaging and display setup.
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="panel settings-wide">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Design</span>
              <h2>Slide themes</h2>
            </div>
            <Palette size={20} className="muted-icon" />
          </div>
          <p className="muted">
            Customize the four built-in themes for new song, scripture, and media slides. Existing slides keep their
            styling until you apply a theme again.
          </p>
          <div className="theme-editor-grid">
            {THEMES.map((base) => {
              const value = { ...base, ...(themes[base.id] ?? {}) };
              return (
                <div className="theme-editor-card" key={base.id}>
                  <div className="theme-editor-preview" style={{ background: value.background, color: value.textColor }}>
                    <span style={{ color: value.accent }}>{base.name}</span>
                    <strong style={{ fontFamily: value.fontFamily }}>Amazing grace</strong>
                  </div>
                  <div className="theme-editor-fields">
                    <label className="field compact-field">
                      <span className="field-label">Background</span>
                      <div className="color-wrap">
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(value.background) ? value.background : '#000000'}
                          onChange={(event) => updateTheme(base.id, 'background', event.target.value)}
                          disabled={!isAdmin}
                        />
                        <input value={value.background} onChange={(event) => updateTheme(base.id, 'background', event.target.value)} disabled={!isAdmin} />
                      </div>
                    </label>
                    <label className="field compact-field">
                      <span className="field-label">Text</span>
                      <div className="color-wrap">
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(value.textColor) ? value.textColor : '#ffffff'}
                          onChange={(event) => updateTheme(base.id, 'textColor', event.target.value)}
                          disabled={!isAdmin}
                        />
                        <input value={value.textColor} onChange={(event) => updateTheme(base.id, 'textColor', event.target.value)} disabled={!isAdmin} />
                      </div>
                    </label>
                    <label className="field compact-field">
                      <span className="field-label">Accent</span>
                      <div className="color-wrap">
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(value.accent) ? value.accent : '#ffffff'}
                          onChange={(event) => updateTheme(base.id, 'accent', event.target.value)}
                          disabled={!isAdmin}
                        />
                        <input value={value.accent} onChange={(event) => updateTheme(base.id, 'accent', event.target.value)} disabled={!isAdmin} />
                      </div>
                    </label>
                    <label className="field compact-field">
                      <span className="field-label">Font</span>
                      <select
                        value={value.fontFamily}
                        onChange={(event) => updateTheme(base.id, 'fontFamily', event.target.value)}
                        disabled={!isAdmin}
                      >
                        {FONT_STACKS.map((font) => (
                          <option value={font.value} key={font.value}>{font.label}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {isAdmin ? (
                    <button type="button" className="button small ghost" onClick={() => resetTheme(base.id)}>
                      Reset to default
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          {isAdmin ? (
            <button type="button" className="button primary align-self-start" onClick={() => void saveThemes()} disabled={savingThemes}>
              {savingThemes ? 'Saving themes…' : 'Save slide themes'}
            </button>
          ) : null}
        </section>

        <SongImportSettings canEdit={user?.role !== 'viewer'} />

        <section className="panel settings-wide">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Design</span>
              <h2>Custom fonts</h2>
            </div>
            <Palette size={20} className="muted-icon" />
          </div>
          <p className="muted">
            Upload .ttf, .otf, .woff, or .woff2 fonts. They appear in the text font picker and are cached by the
            presenter for offline services.
          </p>
          {user?.role !== 'viewer' ? (
            <div className="button-row">
              <input
                ref={fontInputRef}
                type="file"
                accept=".ttf,.otf,.woff,.woff2"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void uploadFont(file);
                }}
              />
              <button type="button" className="button ghost" onClick={() => fontInputRef.current?.click()} disabled={fontBusy}>
                <Upload size={15} /> {fontBusy ? 'Uploading…' : 'Upload font'}
              </button>
            </div>
          ) : null}
          {customFonts.length === 0 ? (
            <p className="empty-inline">No custom fonts yet.</p>
          ) : (
            <div className="font-list">
              {customFonts.map((font) => (
                <div className="font-row" key={font.id}>
                  <strong style={{ fontFamily: `"${font.name}", sans-serif` }}>{font.name}</strong>
                  <span>{font.filename}</span>
                  {user?.role !== 'viewer' ? (
                    <button type="button" className="button small danger" onClick={() => void removeFont(font.id)}>Remove</button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel settings-wide">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Broadcast</span>
              <h2>Sermon podcast</h2>
            </div>
            <button type="button" className="button small ghost" onClick={() => void loadPodcast()}>Refresh</button>
          </div>
          <p className="muted">
            Publish uploaded sermon audio as podcast episodes. Subscribe in Apple Podcasts, Spotify, or any podcast app
            with the feed URL.
          </p>
          <div className="reset-link-row">
            <input readOnly value={podcastFeedUrl} />
            <button
              type="button"
              className="button small ghost"
              onClick={() => void navigator.clipboard.writeText(podcastFeedUrl).then(() => notify('Podcast feed URL copied.', 'success'))}
            >
              Copy feed
            </button>
            <a className="button small ghost" href={podcastFeedUrl} target="_blank" rel="noreferrer">Open feed</a>
          </div>
          {user?.role !== 'viewer' ? (
            <form className="form-stack" onSubmit={createEpisode}>
              <div className="grid-2">
                <Field label="Audio file" hint="Upload sermon audio in the Media library first.">
                  <select value={podcastMediaId} onChange={(event) => setPodcastMediaId(event.target.value)} required>
                    <option value="">Choose an audio file</option>
                    {podcastMedia.map((item) => (
                      <option value={item.id} key={item.id}>
                        {item.originalName} · {Math.round(item.duration)}s
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Service date">
                  <input type="date" value={podcastDate} onChange={(event) => setPodcastDate(event.target.value)} required />
                </Field>
              </div>
              <Field label="Episode title">
                <input value={podcastTitle} onChange={(event) => setPodcastTitle(event.target.value)} required />
              </Field>
              <Field label="Description">
                <textarea value={podcastDescription} onChange={(event) => setPodcastDescription(event.target.value)} rows={3} />
              </Field>
              <button type="submit" className="button primary align-self-start" disabled={podcastBusy || !podcastMediaId}>
                {podcastBusy ? 'Publishing…' : 'Publish episode'}
              </button>
            </form>
          ) : null}
          {podcastEpisodes.length === 0 ? (
            <p className="empty-inline">No podcast episodes yet.</p>
          ) : (
            <div className="webhook-list">
              {podcastEpisodes.map((episode) => (
                <div className="webhook-row" key={episode.id}>
                  <div>
                    <strong>{episode.title}</strong>
                    <span>{episode.serviceDate} · {Math.round(episode.duration / 60)} min · {episode.published ? 'Published' : 'Hidden'}</span>
                  </div>
                  {user?.role !== 'viewer' ? (
                    <>
                      <button type="button" className="button small ghost" onClick={() => void toggleEpisode(episode)}>
                        {episode.published ? 'Hide' : 'Publish'}
                      </button>
                      <button type="button" className="button small danger" onClick={() => void removeEpisode(episode.id)}>Delete</button>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        {isAdmin ? (
          <section className="panel settings-wide">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Security</span>
                <h2>Audit log</h2>
              </div>
              <div className="button-row">
                <button type="button" className="button small ghost" onClick={() => void loadAudit()} disabled={auditLoading}>
                  {auditLoading ? 'Loading…' : 'Refresh'}
                </button>
                <button type="button" className="button small danger" onClick={() => void clearAudit()} disabled={audit.length === 0}>
                  Clear
                </button>
              </div>
            </div>
            <p className="muted">Recent create, update, delete, publish, and administrative actions.</p>
            {audit.length === 0 ? (
              <p className="empty-inline">No audit entries yet.</p>
            ) : (
              <div className="report-scroll">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>User</th>
                      <th>Action</th>
                      <th>Path</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.map((entry) => (
                      <tr key={entry.id}>
                        <td>{formatDateTime(entry.createdAt)}</td>
                        <td>{entry.userName || 'Anonymous'}</td>
                        <td>{entry.method}</td>
                        <td><code>{entry.path}</code></td>
                        <td>{entry.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        {isAdmin ? (
          <section className="panel settings-wide">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Integrations</span>
                <h2>API tokens</h2>
              </div>
              <button type="button" className="button small ghost" onClick={() => void loadAdminTools()}>Refresh</button>
            </div>
            <p className="muted">Use a token as a Bearer credential for the JSON API. Assign the smallest role that works.</p>
            <form className="form-stack" onSubmit={createToken}>
              <div className="grid-2">
                <Field label="Token name">
                  <input value={tokenName} onChange={(event) => setTokenName(event.target.value)} placeholder="Planning integration" required />
                </Field>
                <Field label="Role">
                  <select value={tokenRole} onChange={(event) => setTokenRole(event.target.value)}>
                    <option value="viewer">viewer</option>
                    <option value="editor">editor</option>
                    <option value="admin">admin</option>
                  </select>
                </Field>
              </div>
              <button type="submit" className="button primary align-self-start" disabled={tokenBusy}>
                {tokenBusy ? 'Creating…' : 'Create token'}
              </button>
            </form>
            {newToken ? (
              <div className="form-success">
                <div>Copy this token now. It will not be shown again:</div>
                <div className="reset-link-row">
                  <input readOnly value={newToken} />
                  <button type="button" className="button small ghost" onClick={() => void navigator.clipboard.writeText(newToken)}>Copy</button>
                </div>
              </div>
            ) : null}
            {apiTokens.length > 0 ? (
              <div className="report-scroll">
                <table className="report-table">
                  <thead><tr><th>Name</th><th>Role</th><th>Created</th><th>Last used</th><th /></tr></thead>
                  <tbody>
                    {apiTokens.map((token) => (
                      <tr key={token.id}>
                        <td>{token.name}</td>
                        <td>{token.role}</td>
                        <td>{formatDateTime(token.createdAt)}</td>
                        <td>{token.lastUsedAt ? formatDateTime(token.lastUsedAt) : 'Never'}</td>
                        <td><button type="button" className="button small danger" onClick={() => void removeToken(token.id)}>Revoke</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="empty-inline">No API tokens yet.</p>}
          </section>
        ) : null}

        <PlanningCenterPanel isAdmin={isAdmin} />

        {isAdmin ? (
          <section className="panel settings-wide">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Integrations</span>
                <h2>Spotify</h2>
              </div>
              <button type="button" className="button small ghost" onClick={() => void loadSpotify()}>Refresh</button>
            </div>
            <p className="muted">
              Connect a Spotify account so pre-service and post-service loops can play a playlist in the background.
              Spotify Premium and an open Spotify device are required by Spotify.
            </p>
            <div className="spotify-status">
              <span className={spotifyStatus?.connected ? 'status-badge status-ready' : 'status-badge'}>
                {spotifyStatus?.connected ? `Connected · ${spotifyStatus.user}` : spotifyStatus?.configured ? 'Not connected' : 'Credentials needed'}
              </span>
              {spotifyStatus?.redirectUri ? <code>{spotifyStatus.redirectUri}</code> : null}
            </div>
            {!spotifyStatus?.configured ? (
              <form className="form-stack" onSubmit={saveSpotifyConfig}>
                <div className="grid-2">
                  <Field label="Spotify client ID">
                    <input value={spotifyClientId} onChange={(event) => setSpotifyClientId(event.target.value)} required />
                  </Field>
                  <Field label="Spotify client secret">
                    <input type="password" value={spotifyClientSecret} onChange={(event) => setSpotifyClientSecret(event.target.value)} required />
                  </Field>
                </div>
                <button type="submit" className="button ghost align-self-start" disabled={spotifyBusy}>
                  Save Spotify credentials
                </button>
              </form>
            ) : null}
            <div className="button-row">
              {spotifyStatus?.configured && !spotifyStatus.connected ? (
                <button type="button" className="button primary" onClick={() => void connectSpotify()}>
                  Connect Spotify
                </button>
              ) : null}
              {spotifyStatus?.connected ? (
                <button type="button" className="button danger-ghost" onClick={() => void disconnectSpotify()}>
                  Disconnect
                </button>
              ) : null}
            </div>
            {spotifyStatus?.connected ? (
              <Field label="Playback device" hint="Open Spotify on the device that feeds the room, then select it here.">
                <select value={spotifyStatus.deviceId} onChange={(event) => void saveSpotifyDevice(event.target.value)}>
                  <option value="">First active device</option>
                  {spotifyDevices.map((device) => (
                    <option value={device.id} key={device.id}>
                      {device.name}{device.active ? ' · active' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </section>
        ) : null}

        {isAdmin ? (
          <section className="panel settings-wide">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Deployment</span>
                <h2>Cloud sync</h2>
              </div>
              <span className="muted">{cloudLastSyncAt ? `Last sync ${formatDateTime(cloudLastSyncAt)}` : 'Not synced yet'}</span>
            </div>
            <p className="muted">
              Mirror a published service to another Anthem server. The remote server receives the plan, songs, slides,
              and media files; create an API token on the remote server and paste it here.
            </p>
            <form className="form-stack" onSubmit={saveCloudSettings}>
              <div className="grid-2">
                <Field label="Remote Anthem URL">
                  <input value={cloudUrl} onChange={(event) => setCloudUrl(event.target.value)} placeholder="https://anthem.example.org" required />
                </Field>
                <Field label="Remote API token" hint={cloudTokenSet ? 'A token is already stored. Leave blank to keep it.' : 'Create an admin token on the remote server.'}>
                  <input type="password" value={cloudToken} onChange={(event) => setCloudToken(event.target.value)} placeholder={cloudTokenSet ? '••••••••' : ''} />
                </Field>
              </div>
              <button type="submit" className="button ghost align-self-start" disabled={cloudBusy}>
                {cloudBusy ? 'Saving…' : 'Save cloud target'}
              </button>
            </form>
            <div className="button-row">
              <select value={cloudServiceId} onChange={(event) => setCloudServiceId(event.target.value)}>
                <option value="">Choose a published service</option>
                {cloudServices.filter((service) => service.publishedVersion).map((service) => (
                  <option value={service.id} key={service.id}>
                    {service.title} · {service.serviceDate} · v{service.publishedVersion}
                  </option>
                ))}
              </select>
              <button type="button" className="button primary" onClick={() => void pushCloud()} disabled={cloudBusy || !cloudServiceId || !cloudTokenSet}>
                {cloudBusy ? 'Syncing…' : 'Push to remote'}
              </button>
            </div>
          </section>
        ) : null}

        {isAdmin ? (
          <section className="panel settings-wide">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Integrations</span>
                <h2>Webhooks</h2>
              </div>
            </div>
            <p className="muted">
              Anthem posts JSON to your URL for service, media, song, and comment events. Requests include{' '}
              <code>X-Anthem-Event</code> and, when a secret is set, an HMAC-SHA256 <code>X-Anthem-Signature</code>.
            </p>
            <form className="form-stack" onSubmit={createWebhook}>
              <div className="grid-2">
                <Field label="Name">
                  <input value={webhookName} onChange={(event) => setWebhookName(event.target.value)} placeholder="Planning Center relay" />
                </Field>
                <Field label="URL">
                  <input type="url" value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://example.org/anthem" required />
                </Field>
              </div>
              <div className="grid-2">
                <Field label="Secret" hint="Optional signing secret.">
                  <input value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} />
                </Field>
                <Field label="Events" hint="Comma-separated, or * for all.">
                  <input value={webhookEvents} onChange={(event) => setWebhookEvents(event.target.value)} />
                </Field>
              </div>
              <button type="submit" className="button primary align-self-start" disabled={webhookBusy}>
                {webhookBusy ? 'Creating…' : 'Create webhook'}
              </button>
            </form>
            {webhookTest ? <p className="muted">{webhookTest}</p> : null}
            {webhooks.length > 0 ? (
              <div className="webhook-list">
                {webhooks.map((webhook) => (
                  <div className="webhook-row" key={webhook.id}>
                    <div>
                      <strong>{webhook.name || webhook.url}</strong>
                      <span>{webhook.url}</span>
                      <span>{webhook.events.join(', ') || 'all events'}</span>
                    </div>
                    <button type="button" className="button small ghost" onClick={() => void toggleWebhook(webhook)}>
                      {webhook.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button type="button" className="button small ghost" onClick={() => void testWebhook(webhook.id)}>Test</button>
                    <button type="button" className="button small danger" onClick={() => void removeWebhook(webhook.id)}>Delete</button>
                  </div>
                ))}
              </div>
            ) : <p className="empty-inline">No webhooks yet.</p>}
          </section>
        ) : null}

        {isAdmin ? (
          <section className="panel settings-wide">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Operations</span>
                <h2>Server monitoring</h2>
              </div>
              <button type="button" className="button small ghost" onClick={() => void loadAdminTools()}>Refresh</button>
            </div>
            {monitoring ? (
              <>
                <div className="monitor-grid">
                  <div className="monitor-card"><strong>{Math.floor(monitoring.uptimeSeconds / 3600)}h {Math.floor((monitoring.uptimeSeconds % 3600) / 60)}m</strong><span>Uptime</span></div>
                  <div className="monitor-card"><strong>{Math.round(monitoring.memory.rss / 1024 / 1024)} MB</strong><span>Resident memory</span></div>
                  <div className="monitor-card"><strong>{Math.round(monitoring.memory.heapUsed / 1024 / 1024)} MB</strong><span>JS heap</span></div>
                  <div className="monitor-card"><strong>{Math.round(monitoring.storage.databaseBytes / 1024 / 1024)} MB</strong><span>Database</span></div>
                  <div className="monitor-card"><strong>{Math.round(monitoring.storage.mediaBytes / 1024 / 1024)} MB</strong><span>Media storage</span></div>
                  {Object.entries(monitoring.counts).map(([key, value]) => (
                    <div className="monitor-card" key={key}><strong>{value}</strong><span>{key}</span></div>
                  ))}
                </div>
                <p className="muted"><code>{monitoring.storage.dataDir}</code></p>
                {monitoring.recentAudit.length > 0 ? (
                  <div className="report-scroll">
                    <table className="report-table">
                      <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Path</th><th>Status</th></tr></thead>
                      <tbody>
                        {monitoring.recentAudit.map((entry, index) => (
                          <tr key={`${entry.createdAt}-${index}`}>
                            <td>{formatDateTime(entry.createdAt)}</td>
                            <td>{entry.userName || 'Anonymous'}</td>
                            <td>{entry.method}</td>
                            <td><code>{entry.path}</code></td>
                            <td>{entry.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </>
            ) : <p className="muted">Loading monitoring data…</p>}
          </section>
        ) : null}

        <section className="panel settings-wide">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Licensing</span>
              <h2>CCLI song usage</h2>
            </div>
            <FileSpreadsheet size={20} className="muted-icon" />
          </div>
          <p className="muted">
            Anthem records every song when a service is published. Use this report for your church's CCLI
            copyright license reporting. Songs deleted from the library stay in the report.
          </p>
          <div className="report-controls">
            <Field label="From">
              <input type="date" value={reportFrom} onChange={(event) => setReportFrom(event.target.value)} />
            </Field>
            <Field label="To">
              <input type="date" value={reportTo} onChange={(event) => setReportTo(event.target.value)} />
            </Field>
            <button type="button" className="button ghost" onClick={() => void loadReport()} disabled={reportLoading}>
              {reportLoading ? 'Loading…' : 'Run report'}
            </button>
            <button type="button" className="button primary" onClick={() => void downloadReport()}>
              <Download size={15} /> Download CSV
            </button>
          </div>
          {reportLoaded ? (
            <>
              <p className="report-summary">
                <strong>{reportTotals.uses}</strong> song use{reportTotals.uses === 1 ? '' : 's'} across{' '}
                <strong>{reportTotals.songs}</strong> unique song{reportTotals.songs === 1 ? '' : 's'}.
              </p>
              {reportRows.length === 0 ? (
                <p className="muted">No songs were published in this date range.</p>
              ) : (
                <div className="report-scroll">
                  <table className="report-table">
                    <thead>
                      <tr>
                        <th>Service date</th>
                        <th>Service</th>
                        <th>Song</th>
                        <th>Author</th>
                        <th>CCLI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reportRows.map((row, index) => (
                        <tr key={`${row.serviceDate}-${row.title}-${index}`}>
                          <td>{formatDate(row.serviceDate, 'short')}</td>
                          <td>{row.serviceTitle}</td>
                          <td>{row.title}</td>
                          <td>{row.author || '—'}</td>
                          <td>{row.ccli || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
