import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { NotificationDTO } from '../types/hotel';

interface NotificationBellProps {
  portal: 'customer' | 'staff' | 'admin';
  onSelectTab?: (tab: string) => void;
}

export function NotificationBell({ portal, onSelectTab }: NotificationBellProps) {
  const { user, apiFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationDTO[]>([]);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ notifications: NotificationDTO[] }>(
        `/api/${portal}/notifications`
      );
      setNotifications(res.notifications || []);
    } catch {
      // Ignore transient poll errors
    }
  }, [apiFetch, portal, user]);

  useEffect(() => {
    void loadNotifications();
    const timer = window.setInterval(() => {
      void loadNotifications();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [loadNotifications]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleMarkRead = async (n: NotificationDTO) => {
    if (!n.isRead) {
      try {
        await apiFetch(`/api/${portal}/notifications/${n.id}/read`, { method: 'PATCH' });
        setNotifications((prev) =>
          prev.map((item) => (item.id === n.id ? { ...item, isRead: true } : item))
        );
      } catch {
        // ignore
      }
    }
    if (n.linkTab && onSelectTab) {
      onSelectTab(n.linkTab);
      setOpen(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch(`/api/${portal}/notifications/read-all`, { method: 'POST' });
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
    } catch {
      // ignore
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          void loadNotifications();
        }}
        aria-label="Open notifications"
        className="relative p-2 border border-[#D8D0C4] hover:border-[#141210] bg-[#FFFFFF] text-[#141210] cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-[#9A7240] text-[#FAF8F5] text-[10px] font-mono font-bold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-[#FFFFFF] border border-[#E6E0D6] shadow-lg z-50">
          <div className="px-4 py-3 border-b border-[#EFEAE1] flex items-center justify-between bg-[#FAF8F5]">
            <span className="text-xs font-semibold tracking-wider text-[#141210]">
              NOTIFICATIONS ({unreadCount} unread)
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7D5B30] hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[#EFEAE1]">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#6B6257]">
                No recent notifications.
              </div>
            ) : (
              notifications.slice(0, 20).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void handleMarkRead(n)}
                  className={`w-full text-left px-4 py-3 hover:bg-[#FAF8F5] transition-colors cursor-pointer ${
                    !n.isRead ? 'bg-[#FDFBF7]' : 'bg-[#FFFFFF]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className={`text-xs font-semibold ${!n.isRead ? 'text-[#141210]' : 'text-[#5C554C]'}`}>
                      {n.title}
                    </span>
                    {!n.isRead && <span className="w-2 h-2 bg-[#9A7240] shrink-0 mt-1" />}
                  </div>
                  <p className="text-[11px] text-[#5C554C] mt-0.5 leading-relaxed">{n.message}</p>
                  <span className="text-[10px] text-[#8C8174] tabular-nums block mt-1">
                    {n.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
