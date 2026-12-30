import { useMemo } from 'react';
import { projectFoam } from './foam-isometric.js';

export function FoamIsometric({ picture, ...props }) {
  const { parts, plane, rotation } = picture;
  const { blocks, blade, viewBox, upright } = useMemo(
    () => projectFoam({ parts, plane, rotation }), [parts, plane, rotation]);
  return <svg width="100%" height="100%" viewBox={viewBox} stroke="#315065" strokeWidth=".65"
    strokeLinejoin="round" aria-hidden="true" {...props}>
    {blocks.map(({ fill, side, front, roof }, index) => <g key={index} fill={fill}>
      <polygon points={side} fill={'color-mix(in srgb, ' + fill + ' 65%, #18334c)'} vectorEffect="non-scaling-stroke" />
      <polygon points={upright ? roof : front} fill={'color-mix(in srgb, ' + fill + ' 82%, #18334c)'} vectorEffect="non-scaling-stroke" />
      <polygon points={upright ? front : roof} vectorEffect="non-scaling-stroke" />
    </g>)}
    {blade && <polygon points={blade} fill="#ee8c28" fillOpacity=".62" stroke="#ac4d0b"
      strokeWidth="1.2" vectorEffect="non-scaling-stroke" />}
  </svg>;
}
