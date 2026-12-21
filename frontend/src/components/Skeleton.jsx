// Grey blocks that hold the height of a section until its numbers arrive, so the page doesn't jump.

export function SkeletonStats({ count = 10 }) {
  return (
    <div className="stat-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-stat">
          <span className="skeleton-line skeleton-line--label" />
          <span className="skeleton-line skeleton-line--value" />
          <span className="skeleton-line skeleton-line--note" />
          <span className="skeleton-spark" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCharts({ count = 9 }) {
  return (
    <div className="panel-grid" aria-busy="true" aria-label="Loading charts">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="panel">
          <div className="panel-head">
            <span className="skeleton-line skeleton-line--title" />
          </div>
          <div className="chart-box skeleton-block" />
        </div>
      ))}
    </div>
  );
}
