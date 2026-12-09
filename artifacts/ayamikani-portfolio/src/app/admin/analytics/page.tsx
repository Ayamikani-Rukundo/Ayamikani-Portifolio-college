import { AdminPageHeading, AdminShell } from "@/components/admin-shell";
import { AnalyticsDonut } from "@/components/analytics-donut";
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

type LocationSummary = {
  label: string;
  views: number;
  sessions: Set<string>;
};

const analyticsPageSize = 1000;
const historyPageSize = 25;
const timeZone = "Africa/Kigali";
const dateRanges = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "all", label: "All time" },
] as const;
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
const usRegionNames: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
  MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
  NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin",
  WY: "Wyoming", DC: "District of Columbia",
};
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
  if (country.toUpperCase() === "XX") return null;
  if (!/^[a-z]{2}$/i.test(country)) return country;
  return countryNames.of(country.toUpperCase()) ?? country;
}

function formatRegion(country: string | null, region: string | null) {
  if (!region) return null;
  if (country?.toUpperCase() === "US") return usRegionNames[region.toUpperCase()] ?? region;
  return region;
}

function formatLocation(event: AnalyticsEvent) {
  return [
    event.city,
    formatRegion(event.country, event.region),
    formatCountry(event.country),
  ].filter(Boolean).join(", ");
}

function chartSlices(values: Map<string, number>) {
  const sorted = [...values].sort((a, b) => b[1] - a[1]);
  const slices = sorted.slice(0, 5).map(([label, value]) => ({ label, value }));
  const remaining = sorted.slice(5).reduce((sum, [, value]) => sum + value, 0);
  if (remaining) slices.push({ label: "Other", value: remaining });
  return slices;
}

function analyticsHref(period: string, historyPage = 1) {
  const params = new URLSearchParams();
  if (period !== "30") params.set("period", period);
  if (historyPage > 1) params.set("historyPage", String(historyPage));
  const query = params.toString();
  return `/admin/analytics${query ? `?${query}` : ""}`;
}

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ historyPage?: string; period?: string }>;
}) {
  if (!isSupabaseConfigured) return <SetupNeeded />;

  const supabase = await createSupabaseServerClient();
  const { historyPage: requestedPageValue, period: requestedPeriod } = await searchParams;
  const selectedPeriod = dateRanges.some((range) => range.value === requestedPeriod)
    ? requestedPeriod!
    : "30";
  const periodLabel = dateRanges.find((range) => range.value === selectedPeriod)?.label ?? "30 days";
  const periodDays = selectedPeriod === "all" ? null : Number(selectedPeriod);
  const chartDays = Math.min(periodDays ?? 14, 14);
  const todayKey = getDayKey(new Date());
  const since = periodDays
    ? new Date(`${shiftDayKey(todayKey, -(periodDays - 1))}T00:00:00+02:00`)
    : null;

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
    let query = supabase
      .from("site_analytics_events")
      .select("id, session_id, path, country, region, city, visited_at");
    if (since) query = query.gte("visited_at", since.toISOString());

    const { data, error } = await query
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
  const dailyViews = Array.from({ length: chartDays }, (_, index) => {
    const key = shiftDayKey(todayKey, index - (chartDays - 1));
    const date = new Date(`${key}T12:00:00+02:00`);
    return {
      key,
      label: dayFormatter.format(date),
      count: events.filter((event) => getDayKey(event.visited_at) === key).length,
    };
  });
  const maximumDailyViews = Math.max(1, ...dailyViews.map((day) => day.count));
  const pageCounts = new Map<string, number>();
  const countryViews = new Map<string, number>();
  const locations = new Map<string, LocationSummary>();
  let cityViews = 0;
  let identifiedViews = 0;

  for (const event of events) {
    pageCounts.set(event.path, (pageCounts.get(event.path) ?? 0) + 1);
    const country = formatCountry(event.country) ?? "Country unavailable";
    countryViews.set(country, (countryViews.get(country) ?? 0) + 1);

    const location = formatLocation(event) || "Location unavailable";
    const summary = locations.get(location) ?? { label: location, views: 0, sessions: new Set<string>() };
    summary.views += 1;
    summary.sessions.add(event.session_id);
    locations.set(location, summary);

    if (event.city || event.region || (event.country && event.country.toUpperCase() !== "XX")) identifiedViews += 1;
    if (event.city) cityViews += 1;
  }

  const topPages = [...pageCounts].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const locationRows = [...locations.values()].sort((a, b) => b.views - a.views || a.label.localeCompare(b.label));
  const knownLocations = locationRows.filter((location) => location.label !== "Location unavailable").length;
  const locationCoverage = events.length ? Math.round((identifiedViews / events.length) * 100) : 0;
  const cityCoverage = events.length ? Math.round((cityViews / events.length) * 100) : 0;

  return <AdminShell path="/admin/analytics">
    <div className="admin-content analytics-content">
      <AdminPageHeading
        eyebrow="Audience"
        title="Analytics"
        description="Explore every recorded location and page view. City locations are estimates based on the visitor's public IP."
      />
      {analyticsError ? <section className="admin-card analytics-setup">
        <h2>Analytics could not be loaded</h2>
        <p>Check that Supabase is available and that the <code>analytics-migration.sql</code> migration has been applied, then refresh this page.</p>
      </section> : <>
        <nav className="analytics-range" aria-label="Analytics date range">
          {dateRanges.map((range) => <a
            key={range.value}
            href={analyticsHref(range.value)}
            aria-current={selectedPeriod === range.value ? "page" : undefined}
          >{range.label}</a>)}
        </nav>

        <div className="admin-grid analytics-stats">
          <div className="stat"><b>{sessions.size.toLocaleString()}</b><span>Visitor sessions · {periodLabel}</span></div>
          <div className="stat"><b>{events.length.toLocaleString()}</b><span>Page views · {periodLabel}</span></div>
          <div className="stat"><b>{viewCount.toLocaleString()}</b><span>Page views · all time</span></div>
          <div className="stat"><b>{locationCoverage}%</b><span>Locations identified · {cityCoverage}% with city</span></div>
        </div>

        <section className="admin-card analytics-panel">
          <div className="analytics-panel-heading">
            <div><div className="eyebrow">Last {chartDays} days</div><h2>Daily page views</h2></div>
            <span>{dailyViews.reduce((sum, day) => sum + day.count, 0).toLocaleString()} total</span>
          </div>
          <div className="analytics-chart" role="img" aria-label={`Daily page views over the last ${chartDays} days`}>
            {dailyViews.map((day) => <div className="analytics-day" key={day.key} title={`${day.label}: ${day.count} page views`}>
              <span className="analytics-bar" style={{ height: `${Math.max(3, (day.count / maximumDailyViews) * 100)}%` }} />
              <small>{day.label.split(" ")[1]}</small>
            </div>)}
          </div>
        </section>

        <div className="analytics-columns">
          <section className="admin-card analytics-panel">
            <div className="eyebrow">Most visited · {periodLabel}</div>
            <h2>Popular pages</h2>
            {topPages.length ? <div className="analytics-list">
              {topPages.map(([path, count]) => <div className="analytics-list-row" key={path}>
                <code>{path}</code><strong>{count.toLocaleString()}</strong>
              </div>)}
            </div> : <p className="analytics-empty">Page views will appear here as people visit.</p>}
          </section>
          <section className="admin-card analytics-panel">
            <div className="eyebrow">Coverage · {periodLabel}</div>
            <h2>Location data quality</h2>
            <div className="analytics-coverage">
              <span>{knownLocations.toLocaleString()}</span>
              <p>distinct locations identified</p>
              <small>{(events.length - identifiedViews).toLocaleString()} of {events.length.toLocaleString()} views have no location headers.</small>
            </div>
            <p className="analytics-empty">Vercel estimates city and region from a visitor's IP address. VPNs and mobile networks can report a nearby or different city.</p>
          </section>
        </div>

        <section className="admin-card analytics-panel">
          <div className="analytics-panel-heading">
            <div><div className="eyebrow">All detected places · {periodLabel}</div><h2>Where visits come from</h2></div>
            <span>{locationRows.length.toLocaleString()} locations</span>
          </div>
          <div className="analytics-donut-grid">
            <div>
              <div className="eyebrow">Page views by place</div>
              <AnalyticsDonut label="Page views by place" slices={chartSlices(new Map(locationRows.map((row) => [row.label, row.views])))} />
            </div>
            <div>
              <div className="eyebrow">Page views by country</div>
              <AnalyticsDonut label="Page views by country" slices={chartSlices(countryViews)} />
            </div>
          </div>
          <div className="analytics-location-list">
            <div className="analytics-location-row analytics-location-header">
              <span>Location</span><span>Visitor sessions</span><span>Page views</span>
            </div>
            {locationRows.map((location) => <div className="analytics-location-row" key={location.label}>
              <span>{location.label}</span>
              <strong>{location.sessions.size.toLocaleString()}</strong>
              <strong>{location.views.toLocaleString()}</strong>
            </div>)}
          </div>
        </section>

        <section className="admin-card analytics-panel">
          <div className="eyebrow">Retained history</div>
          <h2>All page views</h2>
          {historyEvents.length ? <div className="analytics-list analytics-recent">
            {historyEvents.map((event) => <div className="analytics-list-row" key={event.id}>
              <span><code>{event.path}</code><small>{formatLocation(event) || "Location unavailable"}</small></span>
              <time dateTime={event.visited_at}>{timeFormatter.format(new Date(event.visited_at))}</time>
            </div>)}
          </div> : <p className="analytics-empty">No visits recorded yet.</p>}
          <div className="analytics-pagination">
            <span>Showing {viewCount ? historyStart + 1 : 0}–{Math.min(historyStart + historyEvents.length, viewCount)} of {viewCount.toLocaleString()} page views</span>
            {totalHistoryPages > 1 && <nav aria-label="Page view history pagination">
              {historyPage > 1 ? <a href={analyticsHref(selectedPeriod, historyPage - 1)}>Newer</a> : <span aria-disabled="true">Newer</span>}
              {historyPage < totalHistoryPages ? <a href={analyticsHref(selectedPeriod, historyPage + 1)}>Older</a> : <span aria-disabled="true">Older</span>}
            </nav>}
          </div>
        </section>
        <p className="analytics-privacy">IP addresses and browser details are not stored. Visitors are grouped using a temporary ID in their browser tab; public-page visits are counted whether or not the visitor is signed in. Location is an IP-based estimate, not GPS.</p>
      </>}
    </div>
  </AdminShell>;
}
