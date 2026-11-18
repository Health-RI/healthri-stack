export type { PropertyShape } from './lib/property-shape';
export type { TargetClassSummary } from './lib/property-shape';
export {
  describeTargetClasses,
  parsePropertyShapes,
  rankTargetClasses,
  targetClassesOf,
} from './lib/property-shape';
export type { ShapeGroups, ShapeValues } from './lib/shape-groups';
export { countMissingRequired, groupShapes, isRequired } from './lib/shape-groups';
export type { WidgetKind } from './lib/widget';
export { deriveWidget, isMultiple } from './lib/widget';
export type { PropertyValues } from './lib/resource-form-data';
export { detectResourceType, valuesFromRdf, valuesToRdf } from './lib/resource-form-data';
export type { ResourceView, ViewRow, ViewValue } from './lib/resource-view';
export { buildResourceView, nestedLabels } from './lib/resource-view';
export { readableName } from './lib/readable-name';
export type { NestedShape } from './lib/nested-shape';
export { parseNestedShapes } from './lib/nested-shape';
export type { NestedEntry, NestedValues } from './lib/nested-form-data';
export {
  emptyEntry,
  filledRecords,
  isEmptyEntry,
  nestedValuesFromRdf,
} from './lib/nested-form-data';
