import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  BookOpen,
  CalendarDays,
  Film,
  Palette,
  LayoutDashboard,
  LogOut,
  Monitor,
  MonitorPlay,
  Music2,
  Settings,
  Users,
  Guitar,
} from 'lucide-react';
import { setThemeOverrides } from '@anthem/shared';
import type { ThemeOverrides } from '@anthem/shared';
import { useAuth } from '../auth';
import { api } from '../api';

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout, offline } = useAuth();
  const navigate = useNavigate();
  const [churchName, setChurchName] = useState('Anthem Church');
  const [notifications, setNotifications] = useState<
    Array<{ id: string; kind: string; body: string; link: string; read: boolean; createdAt: string }>
  >([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const loadNotifications = () => {
    api<{ notifications: typeof notifications }>('/api/notifications')
      .then((data) => setNotifications(data.notifications))
      .catch(() => undefined);
  };

  useEffect(() => {
    api<{ churchName: string }>('/api/public')
      .then((data) => setChurchName(data.churchName))
      .catch(() => undefined);
    api<{ settings: { themes?: ThemeOverrides } }>('/api/settings')
      .then((data) => setThemeOverrides(data.settings.themes))
      .catch(() => undefined);
    loadNotifications();
    const timer = window.setInterval(loadNotifications, 30000);
    const onFocus = () => loadNotifications();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const unread = notifications.filter((item) => !item.read).length;

  const openNotification = async (notification: (typeof notifications)[number]) => {
    if (!notification.read) {
      setNotifications((current) => current.map((item) => (item.id === notification.id ? { ...item, read: true } : item)));
      void api('/api/notifications/read', { method: 'POST', body: { ids: [notification.id] } }).catch(() => undefined);
    }
    setNotificationsOpen(false);
    if (notification.link) navigate(notification.link);
  };

  const markAllRead = async () => {
    setNotifications((current) => current.map((item) => ({ ...item, read: true })));
    await api('/api/notifications/read', { method: 'POST', body: { all: true } }).catch(() => undefined);
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="anthem-mark">A</div>
          <div>
            <strong>Anthem</strong>
            <span>{churchName}</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <LayoutDashboard size={18} />
            <span>Services</span>
          </NavLink>
          <NavLink to="/songs" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <Music2 size={18} />
            <span>Songs</span>
          </NavLink>
          <NavLink to="/media" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <Film size={18} />
            <span>Media</span>
          </NavLink>
          <NavLink to="/themes" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <Palette size={18} />
            <span>Themes</span>
          </NavLink>
          <NavLink to="/bible" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <BookOpen size={18} />
            <span>Bible</span>
          </NavLink>
          <NavLink to="/signage" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <Monitor size={18} />
            <span>Signage</span>
          </NavLink>
          <NavLink to="/stage" className={() => 'nav-item'}>
            <MonitorPlay size={18} />
            <span>Stage</span>
          </NavLink>
          <NavLink to="/band" className={() => 'nav-item'}>
            <Guitar size={18} />
            <span>Band</span>
          </NavLink>
          {user?.role === 'admin' ? (
            <NavLink to="/users" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
              <Users size={18} />
              <span>Team</span>
            </NavLink>
          ) : null}
          <NavLink to="/settings" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
            <Settings size={18} />
            <span>Settings</span>
          </NavLink>
        </nav>

        <div className="sidebar-foot">
          <div className="notification-wrap">
            <button
              type="button"
              className="icon-button notification-button"
              title="Notifications"
              onClick={() => setNotificationsOpen((value) => !value)}
            >
              <Bell size={18} />
              {unread > 0 ? <span className="notification-dot">{unread > 9 ? '9+' : unread}</span> : null}
            </button>
            {notificationsOpen ? (
              <div className="notification-panel">
                <div className="notification-head">
                  <strong>Notifications</strong>
                  {unread > 0 ? <button type="button" className="link-button" onClick={() => void markAllRead()}>Mark all read</button> : null}
                </div>
                {notifications.length === 0 ? (
                  <p className="empty-inline">Nothing new.</p>
                ) : (
                  notifications.slice(0, 12).map((notification) => (
                    <button
                      type="button"
                      key={notification.id}
                      className={`notification-row ${notification.read ? '' : 'unread'}`}
                      onClick={() => void openNotification(notification)}
                    >
                      <span>{notification.body}</span>
                      <em>{new Date(notification.createdAt).toLocaleString()}</em>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
          <div className="user-chip">
            <div className="avatar">{(user?.name || '?').slice(0, 1).toUpperCase()}</div>
            <div>
              <strong>{user?.name}</strong>
              <span>{user?.role}</span>
            </div>
          </div>
          <button type="button" className="icon-button" title="Sign out" onClick={handleLogout}>
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      <main className="app-main">
        {offline ? (
          <div className="offline-banner app-offline-banner" role="status">
            The Anthem server can’t be reached. Services opened on this device before still open, and your edits sync when the server is back.
          </div>
        ) : null}
        {children}
      </main>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const labels: Record<string, string> = {
    draft: 'Draft',
    in_review: 'In review',
    ready: 'Ready',
    archived: 'Archived',
    processing: 'Processing',
    error: 'Error',
  };
  return <span className={`status-badge status-${status}`}>{labels[status] ?? status}</span>;
}

export { CalendarDays };
