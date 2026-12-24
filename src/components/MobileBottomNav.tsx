import React from 'react';
import { LayoutDashboard, Send, Users, MessageSquare, PlugZap } from 'lucide-react';
import { UserAccount } from '../types';
import { TabId } from './Sidebar';
import { canAccessWorkspaceTab } from '../utils/rbac';

interface MobileBottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  currentUser: UserAccount;
  unreadChatCount: number;
  activeCampaignCount: number;
}

const MOBILE_TABS: Array<{ id: TabId; label: string; icon: React.ElementType }> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'campaigns', label: 'Broadcast', icon: Send },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'live_chat', label: 'Chat', icon: MessageSquare },
  { id: 'integrations', label: 'Channels', icon: PlugZap },
];

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  currentUser,
  unreadChatCount,
  activeCampaignCount,
}) => {
  if (currentUser.role === 'member') return null;

  const visibleTabs = MOBILE_TABS.filter((item) => canAccessWorkspaceTab(currentUser, item.id));
  if (visibleTabs.length < 2) return null;

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden shrink-0 border-t border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md z-40"
    >
      <div className="flex items-stretch justify-around px-1 py-1">
        {visibleTabs.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const badge =
            item.id === 'live_chat' && unreadChatCount > 0
              ? unreadChatCount
              : item.id === 'campaigns' && activeCampaignCount > 0
              ? activeCampaignCount
              : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-semibold transition-colors ${
                isActive
                  ? 'text-sky-600 dark:text-sky-400 bg-sky-500/10'
                  : 'text-neutral-500 dark:text-neutral-400 active:bg-neutral-100 dark:active:bg-neutral-900'
              }`}
            >
              <div className="relative">
                <Icon className="w-4 h-4" />
                {badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </div>
              <span className="truncate max-w-full">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
