export default function MotionSkeleton({ label, rows = 3 }) {
  return <div className="qb-loading-skeleton" role="status" aria-label={label}>
    {Array.from({ length: rows }, (_, index) => <div className="qb-skeleton-row" key={index} aria-hidden="true">
      <span /><span><i /><i /></span>
    </div>)}
  </div>;
}
