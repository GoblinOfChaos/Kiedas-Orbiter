import { handlePanelEscape } from '../../lib/panelClosingRule';
import { useEffect, useRef, useState } from 'react';
import { Map, X, ChevronDown, ExternalLink, Flag } from 'lucide-react';
import {
  useAcquisitionDrawerData,
  formatChance,
  getSourceLabel,
  splitUnconfirmed,
} from '../../components/AcquisitionDrawer';
import { hasFanDropLines } from '../../lib/acquisitionDrawerContract';
import BlueprintAcquisitionBox from '../../components/BlueprintAcquisitionBox';
import ItemImage from '../../components/ItemImage';
import BugReporterModal from '../../components/BugReporterModal';
import { useUi } from '../../contexts/UiContext';
import './preview-acquisition.css';
import FarmingTargetAction from '../../components/FarmingTargetAction';

/**
 * Option 01 right-side acquisition drawer (GitHub #110). Presentation only -
 * all source/recipe/wiki data comes from useAcquisitionDrawerData, the same
 * resolver AcquisitionDrawer.jsx's Stable/legacy-Preview variants use, so
 * this never re-derives acquisition facts of its own.
 */
export default function PreviewAcquisitionDrawer({ item, onClose, sideBySide = false, topOffset = 0, panelElementRef }) {
  const { t, i18nData } = useUi();
  const { header: { displayName, uniqueName }, communityOnlyItem, wikiLink, openWikiLink, recipe, displaySources, displayComponentSources, sourceStatus, showAcquisition, blueprint, ingredients, blueprintCost, buildCost, buildDuration, fanFilledItem, browseWfSource } = useAcquisitionDrawerData(item);
  const [showReportModal, setShowReportModal] = useState(false);
  const [altsExpanded, setAltsExpanded] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState({});
  const drawerRef = useRef(null);
  const previousFocusRef = useRef(null);
  const headingId = 'preview-acq-drawer-title';

  // Reset the disclosure/scroll state whenever the drawer starts showing a
  // different item (the drawer stays mounted, only `item` changes) so a
  // collapsed section from the previous item doesn't leak into the new one.
  useEffect(() => {
    setAltsExpanded(false);
    setExpandedGroups({});
    if (drawerRef.current) {
      const body = drawerRef.current.querySelector('[data-preview-acq-body]');
      if (body) body.scrollTop = 0;
    }
  }, [uniqueName]);

  // Focus trap + Escape + focus restoration. Suspended entirely while the
  // nested report modal is open - that modal owns its own close semantics,
  // and closing it must not also close this drawer.
  // sideBySide (TASK-131): the list narrowed itself so no card sits under
  // the panel - there is no backdrop, so the drawer must not steal focus or
  // trap Tab (the cards stay usable); Escape and the close button still
  // close it.
  useEffect(() => {
    if (!item) return undefined;
    const drawer = drawerRef.current;
    if (!sideBySide) previousFocusRef.current = document.activeElement;
    const focusable = () => drawer?.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])') || [];
    if (!sideBySide) focusable()[0]?.focus();

    const onKeyDown = (event) => {
      if (showReportModal) return;
      if (event.key === 'Escape') {
        handlePanelEscape(event, onClose);
        return;
      }
      if (sideBySide || event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (!sideBySide && previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, showReportModal, sideBySide]);

  if (!item) return null;

  const featured = displaySources[0] || null;
  const alternatives = displaySources.slice(1);
  const featuredSplit = featured ? splitUnconfirmed(getSourceLabel(featured, t, i18nData)) : null;

  const renderSourceGroup = (source, groupKey) => (
    <div key={groupKey} className="preview-acq-alt-row preview-acq-source-group">
      <button type="button" className="preview-acq-disclosure-toggle" aria-expanded={!!expandedGroups[groupKey]} onClick={() => setExpandedGroups((current) => ({ ...current, [groupKey]: !current[groupKey] }))}>
        <ChevronDown size={14} className={`preview-acq-chevron ${expandedGroups[groupKey] ? 'is-open' : ''}`} />
        <span>{splitUnconfirmed(getSourceLabel(source, t, i18nData)).text}</span>
      </button>
      {expandedGroups[groupKey] && <div className="preview-acq-alt-rows">
        {source.sources.map((child, childIndex) => <div key={`${groupKey}-${childIndex}`} className="preview-acq-alt-row">
          <span className="preview-acq-alt-row-text">{getSourceLabel(child, t, i18nData)}</span>
          {typeof child.chance === 'number' && <span className="preview-acq-chance-sm">{formatChance(child.chance)}</span>}
        </div>)}
      </div>}
    </div>
  );

  return (
    <>
      {!sideBySide &&
        <div
          className="preview-acq-backdrop"
          onClick={onClose}
        />
      }
      <div
        ref={(node) => { drawerRef.current = node; if (panelElementRef) panelElementRef.current = node; }}
        role="dialog"
        aria-modal={sideBySide ? false : true}
        aria-labelledby={headingId}
        className="preview-acq-drawer"
        style={topOffset ? { top: `${topOffset}px` } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preview-acq-topstrip">
          <span className="preview-acq-topstrip-label">
            <Map size={14} aria-hidden="true" />
            {t('acquisition_drawer.how_to_obtain')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="preview-acq-close"
            aria-label={t('acquisition_drawer.close')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="preview-acq-body" data-preview-acq-body>
          <div className="preview-acq-hero">
            {item.category && <span className="preview-acq-eyebrow">{item.category}</span>}
            <div className="preview-acq-hero-row">
              <h2 id={headingId} className="preview-acq-title">{displayName}</h2>
              <div className="preview-acq-hero-image">
                <ItemImage src={item.image} alt="" placeholderClassName="preview-acq-hero-image" />
              </div>
            </div>
            {item.category !== 'Honoria' && <FarmingTargetAction item={{ ...item, uniqueName, name: item.name || displayName }} className="mt-2" />}
            {recipe && <span className="preview-acq-badge">{t('acquisition_drawer.recipe_badge')}</span>}
            {fanFilledItem && <p className="preview-acq-muted italic">{t('acquisition_drawer.fan_item_note')}</p>}
            {communityOnlyItem && !fanFilledItem && <p className="preview-acq-muted italic">{t('acquisition_drawer.community_only_note')}</p>}
          </div>

          {/* A pure recipe-only item (no sources at all) leads with the
              recipe instead of an empty "Where to start / 0 sources"
              heading - per the handoff spec's required-states table. */}
          {showAcquisition &&
            <>
              <div className="preview-acq-section-head">
                <h3>{t('acquisition_drawer.where_to_start')}</h3>
                <span className="preview-acq-muted">{t(displaySources.length === 1 ? 'acquisition_drawer.sources_count_one' : 'acquisition_drawer.sources_count', { count: displaySources.length })}</span>
              </div>

              {featured ?
                <div className="preview-acq-featured">
                  <div className="preview-acq-featured-top">
                    <span className="preview-acq-muted-label">{t('acquisition_drawer.available_source')}</span>
                    {typeof featured.chance === 'number' &&
                      <span className="preview-acq-chance">{formatChance(featured.chance)}</span>
                    }
                  </div>
                  {featuredSplit.unconfirmed &&
                    <span className="preview-acq-unconfirmed-badge">{t('acquisition_drawer.unconfirmed_badge')}</span>
                  }
                  {featured.type.endsWith('-group')
                    ? renderSourceGroup(featured, `featured-${featured.type}`)
                    : <p className="preview-acq-featured-text">{featuredSplit.text}</p>
                  }
                </div>
              : sourceStatus === 'vaulted' ?
                <p className="preview-acq-vaulted-note">{t('acquisition_drawer.vaulted_no_source')}</p>
              : sourceStatus === 'loading' ?
                <p className="preview-acq-muted italic">{t('acquisition_drawer.checking_item_data')}</p>
              :
                <div className="preview-acq-no-source">
                  <p className="preview-acq-muted italic">{t('acquisition_drawer.unresearched_route')}</p>
                  <button type="button" onClick={() => setShowReportModal(true)} className="preview-acq-report-inline">
                    <Flag size={11} />
                    {t('acquisition_drawer.know_where_found')}
                  </button>
                </div>
              }
              {hasFanDropLines(displaySources) &&
                <p className="preview-acq-muted italic">{t('acquisition_drawer.fan_drop_note')}</p>
              }
              {browseWfSource &&
                <p className="preview-acq-muted italic">{t('acquisition_drawer.browse_wf_note')}</p>
              }
            </>
          }

          {alternatives.length > 0 &&
            <div className="preview-acq-alternatives">
              <button
                type="button"
                className="preview-acq-disclosure-toggle"
                aria-expanded={altsExpanded}
                onClick={() => setAltsExpanded((v) => !v)}
              >
                <ChevronDown size={14} className={`preview-acq-chevron ${altsExpanded ? 'is-open' : ''}`} />
                {t('acquisition_drawer.other_sources')}
                <span className="preview-acq-count-badge">{alternatives.length}</span>
              </button>
              {altsExpanded &&
                <div className="preview-acq-alt-rows">
                  {alternatives.map((s, i) => {
                    const { text, unconfirmed } = splitUnconfirmed(getSourceLabel(s, t, i18nData));
                    const groupKey = `${s.type}-${i}`;
                    if (s.type.endsWith('-group')) {
                      return renderSourceGroup(s, groupKey);
                    }
                    return (
                      <div key={i} className="preview-acq-alt-row">
                        <div className="preview-acq-alt-row-text">
                          {unconfirmed &&
                            <span className="preview-acq-unconfirmed-badge">{t('acquisition_drawer.unconfirmed_badge')}</span>
                          }
                          <span>{text}</span>
                        </div>
                        {typeof s.chance === 'number' &&
                          <span className="preview-acq-chance-sm">{formatChance(s.chance)}</span>
                        }
                      </div>
                    );
                  })}
                </div>
              }
            </div>
          }

          {displayComponentSources.length > 0 &&
            <div className="preview-acq-alternatives">
              <div className="preview-acq-section-head">
                <h3>{t('acquisition_drawer.component_sources')}</h3>
                <span className="preview-acq-muted">{t(displayComponentSources.length === 1 ? 'acquisition_drawer.sources_count_one' : 'acquisition_drawer.sources_count', { count: displayComponentSources.length })}</span>
              </div>
              <div className="preview-acq-alt-rows">
                {displayComponentSources.map((s, i) => {
                  if (s.type.endsWith('-group')) {
                    return <div key={`${s.type}-${i}`} className="preview-acq-alt-row"><span className="preview-acq-alt-row-text">{getSourceLabel(s, t, i18nData)}</span></div>;
                  }
                  const { text, unconfirmed } = splitUnconfirmed(`${s.part} - ${getSourceLabel(s, t, i18nData)}`);
                  return (
                    <div key={i} className="preview-acq-alt-row">
                      <div className="preview-acq-alt-row-text">
                        {unconfirmed && <span className="preview-acq-unconfirmed-badge">{t('acquisition_drawer.unconfirmed_badge')}</span>}
                        <span>{text}</span>
                      </div>
                      {typeof s.chance === 'number' && <span className="preview-acq-chance-sm">{formatChance(s.chance)}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          }

          {displaySources.some((s) => splitUnconfirmed(getSourceLabel(s, t, i18nData)).unconfirmed) &&
            <p className="preview-acq-unconfirmed-note">{t('acquisition_drawer.unconfirmed_price_note')}</p>
          }

          {recipe &&
            <div className="preview-acq-recipe">
              <h3>{t('acquisition_drawer.crafting_requirements')}</h3>
              <div className="preview-acq-recipe-costs">
                {blueprintCost && <span>{t('acquisition_drawer.blueprint_label')} <strong>{blueprintCost}</strong></span>}
                {buildCost && <span>{t('acquisition_drawer.build_label')} <strong>{buildCost}</strong></span>}
                {buildDuration && <span>{t('acquisition_drawer.time_label')} <strong>{buildDuration}</strong></span>}
                {recipe.rushCost > 0 && <span>{t('acquisition_drawer.rush_label')} <strong>{recipe.rushCost} {t('ui.dashboard.platinum')}</strong></span>}
              </div>
              <BlueprintAcquisitionBox
                blueprint={blueprint}
                t={t}
                getSourceLabel={getSourceLabel}
                formatChance={formatChance}
                variant="preview"
              />
              {ingredients.length > 0 &&
                <div className="preview-acq-ingredients">
                  {ingredients.map(({ ingredient, drops }, i) => {
                    return (
                      <div key={`${ingredient.itemType || ingredient.name}-${i}`} className="preview-acq-ingredient">
                        <div className="preview-acq-ingredient-row">
                          <span>{ingredient.count}x {ingredient.name}</span>
                        </div>
                        {drops?.length > 0 &&
                          <div className="preview-acq-ingredient-sources">
                            {drops.map((drop, dropIndex) => (
                              <div key={`${drop.location || 'source'}-${dropIndex}`} className="preview-acq-ingredient-source-row">
                                <span>{getSourceLabel(drop, t)}</span>
                                {typeof drop.chance === 'number' && <span className="preview-acq-chance-sm">{formatChance(drop.chance)}</span>}
                              </div>
                            ))}
                          </div>
                        }
                      </div>
                    );
                  })}
                </div>
              }
            </div>
          }
        </div>

        <div className="preview-acq-footer">
          <button type="button" onClick={openWikiLink} className="preview-acq-wiki-button">
            <ExternalLink size={14} />
            {wikiLink?.isDirect ? t('acquisition_drawer.view_wiki') : t('acquisition_drawer.search_wiki')}
          </button>
          <button type="button" onClick={() => setShowReportModal(true)} className="preview-acq-report-button">
            <Flag size={13} />
            {t('acquisition_drawer.report_source_info')}
          </button>
        </div>
      </div>
      <BugReporterModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        initialDescription={t('acquisition_drawer.bug_report_template', { displayName, uniqueName })}
      />
    </>
  );
}
