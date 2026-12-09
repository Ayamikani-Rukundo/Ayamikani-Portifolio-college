type AnalyticsSlice = {
  label: string;
  value: number;
};

const colors = ["#d9b866", "#8db7a1", "#77a9bd", "#d98272", "#a99bc7", "#8d9f72"];

export function AnalyticsDonut({
  label,
  slices,
}: {
  label: string;
  slices: AnalyticsSlice[];
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (!total) return <p className="analytics-empty">No data for this period.</p>;

  let position = 0;
  const gradient = slices.map((slice, index) => {
    const start = position;
    position += (slice.value / total) * 100;
    return `${colors[index % colors.length]} ${start}% ${position}%`;
  }).join(", ");

  return <div className="analytics-donut-layout">
    <div
      className="analytics-donut"
      role="img"
      aria-label={`${label}: ${total.toLocaleString()} page views`}
      style={{ background: `conic-gradient(${gradient})` }}
    >
      <span>{total.toLocaleString()}</span>
    </div>
    <ul className="analytics-donut-legend">
      {slices.map((slice, index) => <li key={slice.label}>
        <span><i style={{ backgroundColor: colors[index % colors.length] }} />{slice.label}</span>
        <strong>{slice.value.toLocaleString()} · {Math.round((slice.value / total) * 100)}%</strong>
      </li>)}
    </ul>
  </div>;
}
