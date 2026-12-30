import { useId } from 'react';
import './conveyor.css';

export function Conveyor({ path, both = false, active = false, reverse = false, running = false, muted = false }) {
  const id = useId();
  const direction = 'url(#' + id + ')';
  const reversible = both && !running;
  return <g className="conveyor" aria-hidden="true" data-active={active} data-muted={muted}
    data-running={running} data-reverse={reverse}>
    <defs>
      <marker id={id} markerUnits="userSpaceOnUse" markerWidth="17" markerHeight="14"
        refX="17" refY="7" orient="auto-start-reverse" overflow="visible">
        <path d="M1 3L5 7L1 11 M7 3L11 7L7 11" className="conveyor-direction" />
      </marker>
    </defs>
    <path d={path} className="conveyor-rail" />
    <path d={path} className="conveyor-bed" />
    <path d={path} className="conveyor-rollers" markerStart={reversible || reverse ? direction : undefined}
      markerEnd={reversible || !reverse ? direction : undefined} />
  </g>;
}
