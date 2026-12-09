import { AdminPageHeading, AdminShell } from "@/components/admin-shell";
import { SetupNeeded } from "@/components/site";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type AnalyticsEvent = {
  id: number;
  session_id: string;
  path: string;
  country: string | null;
  region: string | null;
  city: string | null;
  visited_at: string;
};

const analyticsPageSize = 1000;
const historyPageSize = 25;
const timeZone = "Africa/Kigali";
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayFormatter = new Intl.DateTimeFormat("en", { timeZone, month: "short", day: "numeric" });
const timeFormatter = new Intl.DateTimeFormat("en", {
  timeZone,
  dateStyle: "medium",
  timeStyle: "short",
});

function getDayKey(value: Date | string) {
  const parts = dayKeyFormatter.formatToParts(new Date(value));
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function shiftDayKey(dayKey: string, offset: number) {
  const [year, month, day] = dayKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return date.toISOString().slice(0, 10);
}

function formatCountry(country: string | null) {
  if (!country) return null;
  if (!/^[A-Z]{2}$/.test(country)) return country;
  return countryNames.of(country) ?? country;
}

function formatLocation(event: AnalyticsEvent) {
  return [event.city, event.region, formatCountry(event.country)].filter(Boolean).join(", ");
}

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ historyPage?: string }>;
}) {
  if (!isSupabaseConfigured) return <SetupNeeded />;

  const supabase = await createSupabaseServerClient();
  const { historyPage: requestedPageValue } = await searchParams;
  const todayKey = getDayKey(new Date());
  const since = new Date(`${shiftDayKey(todayKey, -29)}T00:00:00+02:00`);
  const { count: totalViews, error: countError } = await supabase
    .from("site_analytics_events")
    .select("id", { count: "exact", head: true });

  const viewCount = totalViews ?? 0;
  const requestedPage = requestedPageValue && /^[1-9]\d*$/.test(requestedPageValue)
    ? Number(requestedPageValue)
    : 1;
  const totalHistoryPages = Math.max(1, Math.ceil(viewCount / historyPageSize));
  const historyPage = Number.isSafeInteger(requestedPage)
    ? Math.min(requestedPage, totalHistoryPages)
    : 1;
  const historyStart = (historyPage - 1) * historyPageSize;
  const historyResult = await supabase
    .from("site_analytics_events")
    .select("id, session_id, path, country, region, city, visited_at")
    .order("visited_at", { ascending: false })
    .order("id", { ascending: false })
    .range(historyStart, historyStart + historyPageSize - 1);

  const events: AnalyticsEvent[] = [];
  let analyticsError = countError ?? historyResult.error;
  let analyticsStart = 0;
  while (!analyticsError) {
    const { data, error } = await supabase
      .from("site_analytics_events")
      .select("id, session_id, path, country, region, city, visited_at")
      .gte("visited_at", since.toISOString())
      .order("visited_at", { ascending: false })
      .order("id", { ascending: false })
      .range(analyticsStart, analyticsStart + analyticsPageSize - 1);
    if (error) {
      analyticsError = error;
      break;
    }

    const page = (data ?? []) as AnalyticsEvent[];
    events.push(...page);
    if (page.length < analyticsPageSize) break;
    analyticsStart += analyticsPageSize;
  }

  const historyEvents = (historyResult.data ?? []) as AnalyticsEvent[];
  const sessions = new Set(events.map((event) => event.session_id));
  const todayViews = events.filter((event) => getDayKey(event.visited_at) === todayKey).length;

  const dailyViews = Array.from({ length: 14 }, (_, index) => {
    const key = shiftDayKey(todayKey, index - 13);
    const date = new Date(`${key}T12:00:00+02:00`);
    return {
      key,
      label: dayFormatter.format(date),
      count: events.filter((event) => getDayKey(event.visited_at) === key).length,
    };
  });
  const maximumDailyViews = Math.max(1, ...dailyViews.map((day) => day.count));
  const pageCounts = new Map<string, number>();
  const locationSessions = new Map<string, Set<string>>();
  for (const event of events) {
    pageCounts.set(event.path, (pageCounts.get(event.path) ?? 0) + 1);
    const location = formatLocation(event);
    if (!location) continue;
    const sessionsAtLocation = locationSessions.get(location) ?? new Set<string>();
    sessionsAtLocation.add(event.session_id);
    locationSessions.set(location, sessionsAtLocation);
  }
  const topPages = [...pageCounts].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topLocations = [...locationSessions]
    .map(([location, locationVisitors]) => [location, locationVisitors.size] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  return <AdminShell path="/admin/analytics"><div className="admin-content analytics-content">
    <AdminPageHeading eyebrow="Audience" title="Analytics" description="Visit summaries cover the last 30 days. All recorded page views are retained. Times are shown in Kigali time (Africa/Kigali)." />
    {analyticsError ? <section className="admin-card analytics-setup"><h2>Analytics could not be loaded</h2><p>Check that Supabase is available and that the <code>analytics-migration.sql</code> migration has been applied, then refresh this page.</p></section> : <>
      <div className="admin-grid analytics-stats">
        <div className="stat"><b>{sessions.size.toLocaleString()}</b><span>Visitor sessions · 30 days</span></div>
        <div className="stat"><b>{viewCount.toLocaleString()}</b><span>Page views · all time</span></div>
        <div className="stat"><b>{todayViews.toLocaleString()}</b><span>Page views · today</span></div>
      </div>

      <section className="admin-card analytics-panel">
        <div className="analytics-panel-heading"><div><div className="eyebrow">Last 14 days</div><h2>Daily page views</h2></div><span>{dailyViews.reduce((sum, day) => sum + day.count, 0).toLocaleString()} total</span></div>
        <div className="analytics-chart" role="img" aria-label="Daily page views over the last 14 days">
          {dailyViews.map((day) => <div className="analytics-day" key={day.key} title={`${day.label}: ${day.count} page views`}>
            <span className="analytics-bar" style={{ height: `${Math.max(3, (day.count / maximumDailyViews) * 100)}%` }} />
            <small>{day.label.split(" ")[1]}</small>
          </div>)}
        </div>
      </section>

      <div className="analytics-columns">
        <section className="admin-card analytics-panel"><div className="eyebrow">Most visited · last 30 days</div><h2>Popular pages</h2>
          {topPages.length ? <div className="analytics-list">{topPages.map(([path, count]) => <div className="analytics-list-row" key={path}><code>{path}</code><strong>{count}</strong></div>)}</div> : <p className="analytics-empty">Page views will appear here as people visit.</p>}
        </section>
        <section className="admin-card analytics-panel"><div className="eyebrow">Visitor sessions · last 30 days</div><h2>Where visits come from</h2>
          {topLocations.length ? <div className="analytics-list">{topLocations.map(([location, count]) => <div className="analytics-list-row" key={location}><span>{location}</span><strong>{count}</strong></div>)}</div> : <p className="analytics-empty">Your hosting provider may not supply location data.</p>}
        </section>
      </div>

      <section className="admin-card analytics-panel"><div className="eyebrow">Retained history</div><h2>All page views</h2>
        {historyEvents.length ? <div className="analytics-list analytics-recent">{historyEvents.map((event) => <div className="analytics-list-row" key={event.id}><span><code>{event.path}</code><small>{formatLocation(event) || "Location unavailable"}</small></span><time dateTime={event.visited_at}>{timeFormatter.format(new Date(event.visited_at))}</time></div>)}</div> : <p className="analytics-empty">No visits recorded yet.</p>}
        <div className="analytics-pagination">
          <span>Showing {viewCount ? historyStart + 1 : 0}–{Math.min(historyStart + historyEvents.length, viewCount)} of {viewCount.toLocaleString()} page views</span>
          {totalHistoryPages > 1 && <nav aria-label="Page view history pagination">
            {historyPage > 1 ? <a href={historyPage === 2 ? "/admin/analytics" : `/admin/analytics?historyPage=${historyPage - 1}`}>Newer</a> : <span aria-disabled="true">Newer</span>}
            {historyPage < totalHistoryPages ? <a href={`/admin/analytics?historyPage=${historyPage + 1}`}>Older</a> : <span aria-disabled="true">Older</span>}
          </nav>}
        </div>
      </section>
      <p className="analytics-privacy">Visitor sessions use a temporary ID stored only for this browser tab. IP addresses and browser details are not saved. City-level locations are estimates supplied by the hosting provider and may be imprecise.</p>
    </>}</div></AdminShell>;
}