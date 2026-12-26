import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut, Target, Trophy, ListChecks, MessageCircle, Archive, BookOpen, Settings, Wrench, ChevronUp, Tv, Swords, Users, CalendarDays, UserRound, MonitorPlay, Crown, History } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isPlaceholderMatch, useIsAdmin, useMatches, useLiveMatchUpdates, useMyPredictions, useProfile, useSession } from "@/lib/league";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { NextUpStrip, useMatchReminders } from "@/components/MatchReminders";
import { Button } from "@/components/ui/button";
import { NewsTicker } from "@/components/News";
import { NotificationPrompt, usePushListener } from "@/components/Push";
import { usePalette } from "@/lib/palette";
import { QuickSettings } from "@/components/QuickSettings";
import { HowToPlayGuide } from "@/components/HowToPlayGuide";

type NavItem = { to: string; icon: typeof Target; label: string; short: string; badge?: number };
type NavGroup = { label: string; icon: typeof Target; items: NavItem[] };

function buildGroups(isAdmin: boolean, toPredict: number): NavGroup[] {
  // Declutter (26 Dec): Start menu grouped Play / Watch / Me.
  // Tab bars are derived separately below so Table/Rules/History order is kept.
  return [
    {
      label: "Play",
      icon: Target,
      items: [
        { to: "/dashboard", icon: Target, label: "League Dashboard", short: "Dashboard" },
        { to: "/predict", icon: ListChecks, label: "Make Predictions", short: "Predict", badge: toPredict },
        { to: "/leaderboard", icon: Trophy, label: "League Table", short: "Table" },
        { to: "/rules", icon: BookOpen, label: "Official Rulebook", short: "Rules" },
        { to: "/history", icon: History, label: "Season Story & History", short: "History" },
        { to: "/results", icon: Archive, label: "Results & Archive", short: "Results" },
      ],
    },
    {
      label: "Watch",
      icon: Tv,
      items: [
        { to: "/pdc-players", icon: UserRound, label: "PDC Players", short: "Players" },
        { to: "/premier-league", icon: Crown, label: "Premier League", short: "Premier League" },
        { to: "/pdc-calendar", icon: CalendarDays, label: "PDC Calendar", short: "Calendar" },
        { to: "/chat", icon: MessageCircle, label: "Live Chatroom", short: "Chat" },
        { to: "/media", icon: Tv, label: "Sports Media Dock", short: "Media" },
      ],
    },
    {
      label: "Me",
      icon: Settings,
      items: [
        { to: "/profile", icon: Settings, label: "My Profile & Settings", short: "Profile" },
        ...(isAdmin ? [{ to: "/admin", icon: Wrench, label: "Admin Command Center", short: "Admin" }] : []),
      ],
    },
  ];
}

function tabGroupFor(pathname: string, groups: NavGroup[]): NavGroup {
  const find = (to: string) => groups.flatMap((g) => g.items).find((i) => i.to === to)!;
  if (["/leaderboard", "/rules", "/history"].some((to) => pathname.startsWith(to))) {
    return { label: "Standings", icon: Trophy, items: [find("/leaderboard"), find("/rules"), find("/history")] };
  }
  if (["/predict", "/results"].some((to) => pathname.startsWith(to))) {
    return { label: "Matches", icon: Swords, items: [find("/predict"), find("/results")] };
  }
  if (["/pdc-calendar", "/pdc-players", "/premier-league"].some((to) => pathname.startsWith(to))) {
    return { label: "PDC Center", icon: CalendarDays, items: [find("/pdc-calendar"), find("/pdc-players"), find("/premier-league")] };
  }
  if (["/chat", "/media"].some((to) => pathname.startsWith(to))) {
    return { label: "Lounge", icon: Users, items: [find("/chat"), find("/media")] };
  }
  const group = groups.find((g) => g.items.some((i) => pathname.startsWith(i.to))) ?? groups[0]!;
  const item = group.items.find((i) => pathname.startsWith(i.to)) ?? group.items[0]!;
  return { label: group.label, icon: group.icon, items: [item] };
}

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: user } = useSession();
  usePalette();
  const { data: profile } = useProfile(user?.id);
  const { data: isAdmin } = useIsAdmin(user?.id);
  const { data: matches = [] } = useMatches();
  useLiveMatchUpdates();
  const { data: myPicks = [] } = useMyPredictions(user?.id);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const now = Date.now();
  const toPredict = matches.filter(
    (m) =>
      m.status === "upcoming" &&
      !isPlaceholderMatch(m) &&
      new Date(m.starts_at).getTime() > now &&
      !myPicks.some((p) => p.match_id === m.id),
  ).length;
  useMatchReminders();
  usePushListener();

  const groups = buildGroups(!!isAdmin, toPredict);
  const activeGroup: NavGroup = tabGroupFor(pathname, groups);
  const activeItem: NavItem = activeGroup.items.find((i) => pathname.startsWith(i.to)) ?? activeGroup.items[0]!;

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 pb-4 pt-5 sm:px-6">
        <div className="relative min-w-0 overflow-hidden">
          <Link to="/profile" className="mb-1 block truncate text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-primary">
            {profile?.display_name ? `Hi, ${profile.display_name} · Darts Predictor League` : "Darts Predictor League"}
          </Link>
          <h1 className="truncate font-display text-4xl leading-none">{title}</h1>
          {subtitle ? <p className="mt-1 truncate text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          {pathname === "/dashboard" ? <QuickSettings /> : null}
          <Link to="/profile" aria-label="Your profile">
            <PlayerAvatar path={profile?.avatar_url} name={profile?.display_name} className="size-10" />
          </Link>
          <Button variant="ghost" size="icon" onClick={signOut} aria-label="Sign out">
            <LogOut className="size-5" />
          </Button>
        </div>
      </header>

      {activeGroup.items.length > 1 ? (
        <nav aria-label={`${activeGroup.label} sections`} className="mx-4 mb-3 grid auto-cols-fr grid-flow-col border-2 border-border bg-secondary sm:mx-6">
          {activeGroup.items.map((item) => {
            const Icon = item.icon;
            const on = item.to === activeItem.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={on ? "page" : undefined}
                className={`relative flex h-11 items-center justify-center gap-2 text-sm font-bold uppercase tracking-wide transition-colors ${on ? "bg-primary text-primary-foreground" : "text-secondary-foreground hover:bg-muted"}`}
              >
                <Icon className="size-4" />
                {item.short}
                {item.badge ? (
                  <span className="bg-accent px-1.5 text-[10px] font-bold text-accent-foreground">{item.badge}</span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      ) : null}

      <NewsTicker />
      {/* Dashboard has the merged Next fixture card, so no duplicate strip there. */}
      {pathname === "/dashboard" ? null : <NextUpStrip />}
      <NotificationPrompt />

      <main className="flex-1 px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-4 sm:px-6">{children}</main>

      <Taskbar groups={groups} activeGroup={activeGroup} activeItem={activeItem} toPredict={toPredict} />
    </div>
  );
}

function Taskbar({
  groups,
  activeGroup,
  activeItem,
  toPredict,
}: {
  groups: NavGroup[];
  activeGroup: NavGroup;
  activeItem: NavItem;
  toPredict: number;
}) {
  const [open, setOpen] = useState(false);
  const [guide, setGuide] = useState(false);
  const [now, setNow] = useState("");

  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    tick();
    const t = setInterval(tick, 30000);
    return () => clearInterval(t);
  }, []);

  const ActiveIcon = activeItem.icon;

  return (
    <footer className="race-taskbar fixed inset-x-0 bottom-0 z-40 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-t-2 border-border bg-secondary p-2 pb-[calc(.5rem+env(safe-area-inset-bottom))] text-secondary-foreground">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" aria-label="Start menu" className="retro-start relative h-11 gap-2 rounded-none border-2 px-3 font-bold">
            <Target className="text-primary" />Start
            <ChevronUp className={`transition-transform ${open ? "rotate-180" : ""}`} />
            {toPredict > 0 ? (
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center bg-accent px-1 text-[10px] font-bold text-accent-foreground">
                {toPredict > 9 ? "9+" : toPredict}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={10} className="max-h-[70vh] w-[min(330px,calc(100vw-16px))] overflow-y-auto rounded-none border-2 p-0">
          <nav aria-label="Start menu" className="grid grid-cols-[28px_minmax(0,1fr)]">
            <div className="flex items-center justify-center bg-primary text-primary-foreground">
              <span className="rotate-180 whitespace-nowrap font-display text-lg [writing-mode:vertical-rl]">Darts Predictor League</span>
            </div>
            <div className="py-1">
              {groups.map((group) => (
                <div key={group.label} className="border-b border-border/60 py-1 last:border-b-0">
                  {group.items.length > 1 ? (
                    <p className="px-4 pb-0.5 pt-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{group.label}</p>
                  ) : null}
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const on = activeItem.to === item.to;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setOpen(false)}
                        aria-current={on ? "page" : undefined}
                        className={`flex h-11 items-center gap-3 text-sm hover:bg-muted ${group.items.length > 1 ? "pl-6 pr-4" : "px-4"} ${on ? "bg-muted font-semibold" : ""}`}
                      >
                        <Icon className="size-4 text-primary" />
                        <span className="flex-1">{item.label}</span>
                        {item.badge ? (
                          <span className="bg-accent px-1.5 text-[10px] font-bold text-accent-foreground">{item.badge}</span>
                        ) : null}
                      </Link>
                    );
                  })}
                  {group.label === "Play" ? (
                    <button
                      type="button"
                      onClick={() => { setOpen(false); setGuide(true); }}
                      className="flex h-11 w-full items-center gap-3 pl-6 pr-4 text-left text-sm hover:bg-muted"
                    >
                      <MonitorPlay className="size-4 text-primary" />
                      <span className="flex-1">How to…</span>
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </nav>
        </PopoverContent>
      </Popover>
      <HowToPlayGuide open={guide} onOpenChange={setGuide} />
      <div className="flex min-w-0 items-center gap-2 border-l border-border pl-2">
        <ActiveIcon className="size-4 shrink-0 text-primary" />
        <span className="truncate text-xs font-medium">
          {activeGroup.items.length > 1 ? `${activeGroup.label} › ` : ""}{activeItem.short}
        </span>
      </div>
      <time className="shrink-0 border-l border-border px-2 text-xs tabular-nums">{now}</time>
    </footer>
  );
}
