import { getItemDrops, resolveBlueprintOrigin } from './acquisitionData.js';
import { localizeOverrideText } from './acquisitionTemplates.js';
import { sortByChanceDesc, sortSourcesByChanceInRotations } from './chanceSort.js';
import { getArcaneSupplementRoutes } from './arcaneSupplementRoutes.js';
import { buildBlueprintAcquisitionRows, buildIngredientSourceRows, getRelicSourceLabel, prepareAcquisitionSources } from './relicSources.js';
import { ACQUISITION_MODEL_INGREDIENT_RELICS, buildIngredientRowsWithModel } from './acquisitionModel/ingredientRelicRows.js';
import { ACQUISITION_MODEL_RELICS, replaceComponentRelicRows, replaceRelicRows } from './acquisitionModel/relicRows.js';
import { sourceLabel } from './sourceLabel.js';
import { splitAcquisitionRouteText } from './acquisitionInfo.js';
import { isCommunityOnlyItem } from './communityOnlyItems.js'

// A flat toFixed(1) rounds real sub-1% drop chances (0.06%, 0.0335%) down to
// "0.1%" or even "0.0%" - the latter reads as "doesn't drop here", which is
// wrong. Scale precision with magnitude so small-but-real chances stay visible.
export function formatChance(chance) {
  const pct = chance * 100;
  if (pct <= 0) return '0%';
  if (pct >= 1) return `${pct.toFixed(1)}%`;
  if (pct >= 0.1) return `${pct.toFixed(2)}%`;
  if (pct >= 0.01) return `${pct.toFixed(3)}%`;
  return `${pct.toPrecision(2)}%`;
}

function formatDropLocation(location) {
  if (!location) return null;
  const endless = String(location).match(/^(?:(.+?)\/)?Endless:\s*Tier\s*(\d+)(?:\s*\(([^)]+)\))?$/i);
  if (endless) {
    const region = endless[1] ? `${endless[1]} ` : '';
    const mode = endless[3] ? ` (${endless[3]})` : '';
    return `${region}Endless reward — Tier ${endless[2]}${mode}`;
  }
  return location;
}

// Convention for hand-written overrides: a leading "Unconfirmed — " marks
// text that isn't fully verified (e.g. a price is known but the wiki page
// doesn't state a vendor/method). Stripped for display and shown as a flag
// instead, so it reads as a caveat rather than part of the acquisition text.
const UNCONFIRMED_PREFIX = 'Unconfirmed — ';

export function splitUnconfirmed(text) {
  if (typeof text === 'string' && text.startsWith(UNCONFIRMED_PREFIX)) {
    return { text: text.slice(UNCONFIRMED_PREFIX.length), unconfirmed: true };
  }
  return { text, unconfirmed: false };
}

export function getSourceLabel(source, t = (k) => k, i18nData = null) {
  if (!source) return '';
  const rotationValue = source.rotation || source.rotationOrTable;
  const rotation = rotationValue ? ` Rot ${rotationValue}` : '';
  const textWithPlace = (value) => {
    if (!value) return source.placeLabel || '';
    if (!source.placeLabel || value.toLocaleLowerCase().includes(String(source.placeLabel).toLocaleLowerCase())) return value;
    return `${value} — ${source.placeLabel}`;
  };

  switch (source.type) {
    case 'override':
      // localizeOverrideText is a no-op fallback to the raw English text
      // whenever there's no matching template or no translation for the
      // active locale (see GitHub #111 Phase 3) - it never runs upstream of
      // acquisitionInfo.js's guard-regex chain, only at final display time.
      return source.text ? textWithPlace(localizeOverrideText(source.text, i18nData)) : sourceLabel(source);
    case 'non-drop':
      return textWithPlace(source.text) || sourceLabel(source);
    case 'wiki':
      return textWithPlace(source.text) || sourceLabel(source);
    case 'wiki-status':
      return textWithPlace(source.text) || sourceLabel(source);
    case 'verified-route':
      return textWithPlace(source.text) || sourceLabel(source);
    case 'blueprint':
      return `${source.location || t('nav.foundry')}${source.blueprintName ? ` - ${source.blueprintName}` : ''}`;
    case 'drop':
      return sourceLabel(source) || [formatDropLocation(source.location), source.dropType && `— ${source.dropType}`].filter(Boolean).join(' ');
    case 'relic':
      return getRelicSourceLabel(source, t);
    case 'relic-group': {
      const count = t('acquisition_drawer.sources_count', { count: source.relicCount });
      const tiers = (source.raritySummary || [])
        .slice(0, 2)
        .map((rarity) => t(`ui.relic_rarity.${String(rarity).toLowerCase()}`))
        .filter(Boolean)
        .join(' / ');
      return `${t('acquisition_drawer.other_sources')} — ${count}${tiers ? ` (${tiers})` : ''}`;
    }
    case 'mission-group':
    case 'source-group':
      return `${t('acquisition_drawer.other_sources')} — ${t('acquisition_drawer.sources_count', { count: source.count })}`;
    case 'mission': {
      const label = sourceLabel(source);
      const nodes = Array.isArray(source.nodes) && source.nodes.length ? ` — ${source.nodes.join('; ')}` : '';
      return `${label}${nodes}`.trim();
    }
    case 'enemy':
      return sourceLabel(source);
    case 'bounty':
      return sourceLabel(source);
    case 'sortie':
      return sourceLabel(source);
    case 'transient':
      return `${source.objectiveName || t('acquisition_drawer.arbitration_reward')}${rotation}`;
    case 'key':
      return `${source.keyName || t('acquisition_drawer.key_reward')}${rotation}`;
    case 'syndicate':
      return sourceLabel(source);
    case 'avatar':
      return sourceLabel(source);
    case 'unresearched':
      return t('acquisition_drawer.unresearched_route');
    default:
      // Keep the drawer useful if a new drops.wf source type is added before
      // its specialized display text is implemented.
      return sourceLabel(source) || source.text || '';
  }
}

export function formatCredits(value) {
  return Number.isFinite(Number(value)) ? `${Number(value).toLocaleString()} Credits` : null;
}

export function formatDuration(seconds) {
  const totalMinutes = Math.round(Number(seconds) / 60);
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return null;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours && minutes ? `${hours}h ${minutes}m` : hours ? `${hours}h` : `${minutes}m`;
}

function sourceRowsWithUniqueLabels(rows, getSourceLabel, t) {
  const seen = new Set();
  const unique = [];
  for (const row of rows) {
    if (row?.type?.endsWith('-group')) {
      const children = sourceRowsWithUniqueLabels(row.sources || [], getSourceLabel, t);
      unique.push({ ...row, sources: children });
      continue;
    }
    const label = getSourceLabel(row, t);
    const identity = `${label}|${row?.chance ?? ''}`;
    if (!label || seen.has(identity)) continue;
    seen.add(identity);
    unique.push(row);
  }
  return unique;
}

/**
 * The common drawer contract. Both presentations receive the same heading,
 * source status, grouped rows, blueprint box, costs, and ingredient rows.
 * Only layout and open/close interactions belong to the presentations.
 * The optional readers keep this assembly testable without I/O.
 */
export function assembleAcquisitionDrawer(item, {
  info = item?.info,
  codexLoading = false,
  dropIndex = {},
  exportData = {},
  rarityIndex = null,
  t = (key) => key,
  getItemDrops: readDrops = getItemDrops,
  resolveBlueprintOrigin: readOrigin = resolveBlueprintOrigin,
} = {}) {
  const displayName = item?.displayName;
  const uniqueName = item?.uniqueName;
  const recipe = info?.recipe;
  const context = { exportData };
  // A recipe already explains crafting; keep only concrete acquisition routes.
  const allSources = sortSourcesByChanceInRotations((info?.sources || []).filter((source) => !(
    recipe && source?.type === 'non-drop' &&
    /^Built in the Foundry from a blueprint(?: and its components)?/.test(source.text || '')
  )));
  const sources = allSources.filter((source) => !source?.part);
  const componentSources = sortSourcesByChanceInRotations(allSources.filter((source) => source?.part));
  const ownRows = ACQUISITION_MODEL_RELICS
    ? replaceRelicRows(uniqueName, sources, context, { t })
    : sources;
  const componentRows = ACQUISITION_MODEL_RELICS
    ? replaceComponentRelicRows(componentSources, recipe, context, { t })
    : componentSources;
  const options = { rarityIndex, itemType: recipe?.blueprintUniqueName || uniqueName };
  const preparedSources = prepareAcquisitionSources(ownRows, options);
  // This legacy preparation puts text-only rows first. The completed Arcane
  // lists use the existing shared chance sorter so drops remain above shops.
  const displaySources = getArcaneSupplementRoutes(uniqueName).length
    ? sortByChanceDesc(preparedSources)
    : preparedSources;
  const displayComponentSources = prepareAcquisitionSources(componentRows, options);
  const sourceStatus = displaySources.length ? 'sources'
    : info?.vaulted === true ? 'vaulted'
    : recipe ? 'recipe'
    : codexLoading ? 'loading' : 'unresearched';

  let blueprint = null;
  if (recipe?.blueprintUniqueName) {
    const rows = buildBlueprintAcquisitionRows(displayName, recipe, dropIndex,
      readDrops(recipe.blueprintUniqueName), rarityIndex, readOrigin(displayName, recipe), sources);
    const modelRows = ACQUISITION_MODEL_RELICS
      ? replaceRelicRows(recipe.blueprintUniqueName, rows, context, { t })
      : rows;
    const word = String(t('acquisition_drawer.blueprint_label') || 'Blueprint').replace(/[：:]\s*$/, '').trim();
    // The blueprint's origin is often one long wiki paragraph. Give every route its own row, and keep
    // purchases of the finished item out of the blueprint box (they belong to the item's own routes).
    const COMPLETE_ITEM_ROUTE = /Purchased complete|Sold fully built|\bthree-Forma bundle\b/i;
    const separateRoutes = modelRows.flatMap((row) => row?.type === 'non-drop' && typeof row.text === 'string' && row.text.length > 160
      ? splitAcquisitionRouteText(row.text).filter((route) => !COMPLETE_ITEM_ROUTE.test(route)).map((route) => ({ ...row, text: route }))
      : [row]);
    // A route already listed in the item's own rows is not repeated in the blueprint box.
    const routeKey = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const ownRouteKeys = new Set();
    const collectOwn = (rows) => { for (const row of rows || []) { if (row?.sources) collectOwn(row.sources); else if (row?.type === 'non-drop' && row.text) ownRouteKeys.add(routeKey(row.text)); } };
    collectOwn(displaySources);
    const blueprintRows = separateRoutes.filter((row) => !(row?.type === 'non-drop' && ownRouteKeys.has(routeKey(row.text))));
    blueprint = {
      heading: `1x ${displayName} ${word}`,
      rows: sourceRowsWithUniqueLabels(blueprintRows, getSourceLabel, t),
    };
  }
  const ingredients = (recipe?.ingredients || []).map((ingredient) => {
    const existingRows = buildIngredientSourceRows(ingredient, dropIndex, readDrops(ingredient.itemType), rarityIndex);
    const drops = ACQUISITION_MODEL_INGREDIENT_RELICS
      ? buildIngredientRowsWithModel(ingredient, existingRows, context, { t })
      : existingRows;
    return { ingredient, drops };
  });

  return {
    header: { displayName, uniqueName },
    fanFilledItem: (exportData?.FanFilledItems || []).includes(uniqueName),
    communityOnlyItem: isCommunityOnlyItem(uniqueName),
    browseWfSource: hasBrowseWfLines(sources),
    info, recipe, wikiLink: info?.wikiLink, codexLoading,
    displaySources, displayComponentSources, sourceStatus,
    showAcquisition: sourceStatus !== 'recipe',
    blueprint, ingredients,
    blueprintCost: recipe?.blueprintMarketEligible === false ? null : formatCredits(recipe?.blueprintCost),
    buildCost: recipe ? formatCredits(recipe.buildCost) : null,
    buildDuration: recipe ? formatDuration(recipe.buildTime) : null,
  };
}

// True when a way-to-get line (or a line inside a group) was filled from the fan drop list.
export const hasFanDropLines = (sources) => (sources || []).some((s) => s?.fanFill || hasFanDropLines(s?.sources));
// Creator glyph codes come from the community site browse.wf (AGENTS.md rule 4: marked on screen).
export const hasBrowseWfLines = (sources) => (sources || []).some((s) => s?.source === 'browse.wf' || hasBrowseWfLines(s?.sources));

export { sourceRowsWithUniqueLabels };
