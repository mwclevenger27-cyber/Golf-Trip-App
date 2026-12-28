import { mergeLookup } from './lib/courseLookup.js';
import { useCourseGreens, useSeedKnown } from './useGreens.js';
import { assignHazards, assignFairways } from './lib/geo.js';
import { courseFileNo } from './lib/courses.js';

export function mapCourse(round, found) {
  return assignFairways(assignHazards(mergeLookup(round.holes, found), found.hazards), found.fairways);
}

// Loads the course's real greens (built from OpenStreetMap) and saves any
// holes that public maps already number, the first time anyone opens it.
export function useAutoMap(round, api) {
  const course = useCourseGreens(courseFileNo(round));
  useSeedKnown(round, course, api);
  return course;
}
