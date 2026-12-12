import type { Component } from 'svelte';
import Bot from '@lucide/svelte/icons/bot';
import Briefcase from '@lucide/svelte/icons/briefcase';
import Building2 from '@lucide/svelte/icons/building-2';
import CalendarCheck from '@lucide/svelte/icons/calendar-check';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import ChartLine from '@lucide/svelte/icons/chart-line';
import ClipboardList from '@lucide/svelte/icons/clipboard-list';
import CornerUpRight from '@lucide/svelte/icons/corner-up-right';
import Database from '@lucide/svelte/icons/database';
import Ellipsis from '@lucide/svelte/icons/ellipsis';
import FileText from '@lucide/svelte/icons/file-text';
import Gauge from '@lucide/svelte/icons/gauge';
import Globe from '@lucide/svelte/icons/globe';
import HeartPulse from '@lucide/svelte/icons/heart-pulse';
import ImageIcon from '@lucide/svelte/icons/image';
import Inbox from '@lucide/svelte/icons/inbox';
import Kanban from '@lucide/svelte/icons/kanban';
import ListOrdered from '@lucide/svelte/icons/list-ordered';
import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
import Mail from '@lucide/svelte/icons/mail';
import Menu from '@lucide/svelte/icons/menu';
import Newspaper from '@lucide/svelte/icons/newspaper';
import Puzzle from '@lucide/svelte/icons/puzzle';
import Rocket from '@lucide/svelte/icons/rocket';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import Settings from '@lucide/svelte/icons/settings';
import Tags from '@lucide/svelte/icons/tags';
import Timer from '@lucide/svelte/icons/timer';
import Users from '@lucide/svelte/icons/users';
import Wrench from '@lucide/svelte/icons/wrench';
import Wallet from '@lucide/svelte/icons/wallet';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ICONS: Record<string, Component<any>> = {
  bot: Bot,
  briefcase: Briefcase,
  'building-2': Building2,
  'calendar-check': CalendarCheck,
  'calendar-days': CalendarDays,
  'chart-line': ChartLine,
  'clipboard-list': ClipboardList,
  'corner-up-right': CornerUpRight,
  database: Database,
  ellipsis: Ellipsis,
  'file-text': FileText,
  gauge: Gauge,
  globe: Globe,
  'heart-pulse': HeartPulse,
  image: ImageIcon,
  inbox: Inbox,
  kanban: Kanban,
  'layout-dashboard': LayoutDashboard,
  'list-ordered': ListOrdered,
  mail: Mail,
  menu: Menu,
  newspaper: Newspaper,
  puzzle: Puzzle,
  rocket: Rocket,
  'scroll-text': ScrollText,
  settings: Settings,
  tags: Tags,
  timer: Timer,
  users: Users,
  wallet: Wallet,
  wrench: Wrench,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const iconFor = (name: string): Component<any> => ICONS[name] ?? FileText;
