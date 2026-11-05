import type { components } from './api-types';

type Schemas = components['schemas'];

export type Language = Schemas['Language'];
export type Site = Schemas['Site'];
export type Page = Schemas['Page'];
export type PageKind = Schemas['PageKind'];
export type Block = Schemas['Block'];
export type Image = Schemas['Image'];
export type Link = Schemas['Link'];
export type OptionalLink = Schemas['OptionalLink'];
export type IconLink = Schemas['IconLink'];
export type NavItem = Schemas['NavItem'];
export type Alternate = Schemas['Alternate'];
export type Card = Schemas['Card'];
export type Feature = Schemas['Feature'];
export type ExpanderItem = Schemas['ExpanderItem'];
export type ServiceOverview = Schemas['ServiceOverview'];
export type ServiceSummary = Schemas['ServiceSummary'];
export type Facet = Schemas['Facet'];
export type FacetValue = Schemas['FacetValue'];

/** The variant of {@link Block} whose `type` is `T`, so a block component can type its input. */
export type BlockOf<T extends Block['type']> = Extract<Block, { type: T }>;
