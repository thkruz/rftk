/**
 * Pointing geometry for antennas: the angle between two directions given as azimuth and elevation.
 */
import { requireFinite, requireRange } from '../core/validate';

const DEG = Math.PI / 180;

/**
 * Great-circle angle, degrees (0 to 180), between two directions given by azimuth and elevation (any azimuth, wrapping
 * included; elevation -90 to 90). The directions are the unit vectors (cos el cos az, cos el sin az, sin el); the angle
 * between them is atan2(|a x b|, a . b) (Lagrange's identity, docs/validation/derivations.md, "angular-separation"). This
 * form has no acos clamp and keeps its accuracy for tiny and near-antipodal separations. Azimuth zero point and sense
 * cancel: only the difference of azimuths enters.
 */
export function angularSeparationDeg(params: {
  azimuth1Deg: number;
  elevation1Deg: number;
  azimuth2Deg: number;
  elevation2Deg: number;
}): number {
  requireFinite('azimuth1Deg', params.azimuth1Deg);
  requireFinite('azimuth2Deg', params.azimuth2Deg);
  requireRange('elevation1Deg', params.elevation1Deg, -90, 90, 'deg');
  requireRange('elevation2Deg', params.elevation2Deg, -90, 90, 'deg');
  const e1 = params.elevation1Deg * DEG;
  const e2 = params.elevation2Deg * DEG;
  const da = (params.azimuth2Deg - params.azimuth1Deg) * DEG;
  const cosDa = Math.cos(da);
  const x = Math.cos(e2) * Math.sin(da);
  const y = Math.cos(e1) * Math.sin(e2) - Math.sin(e1) * Math.cos(e2) * cosDa;
  const dot = Math.sin(e1) * Math.sin(e2) + Math.cos(e1) * Math.cos(e2) * cosDa;
  return Math.atan2(Math.hypot(x, y), dot) / DEG;
}
