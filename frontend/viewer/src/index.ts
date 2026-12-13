/**
 * Public API of the viewer, for the dev page in src/page and for the site's home page
 * (frontend/src/components/house/house-view.tsx).
 */
export { createViewer } from './viewer/viewer';
export type { Viewer, ViewerOptions, ViewerEvents, ViewerState, RoomInfo, ElementInfo, PlanData, CameraInfo, PlaceResult, Measurement, SavedView } from './viewer/viewer';
export type { Anchor, AnchorSide, NoAnchorReason } from './viewer/anchors';
export type { NoteTag } from './viewer/notes';
export { parseHouse, HouseParseError } from './house/parse';
export type { ParseResult } from './house/parse';
export type * from './house/types';
