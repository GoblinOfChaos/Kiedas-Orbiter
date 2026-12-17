import { Award } from 'lucide-react';
import { useUi } from '../contexts/UiContext';
import { IS_PREVIEW } from '../lib/buildProfile';
import { ownedRivenStatLetters, STAT_GRADE_COLORS } from '../lib/rivenStatGrade';

const STATUS_STYLE = {
  'good': 'text-green-400',
  'off-target': 'text-kronos-dim',
  'safe-negative': 'text-green-400',
  'risky-negative': 'text-red-400',
  'missing-required': 'text-red-400'
};

const STATUS_LABEL_KEY = {
  'good': 'riven_grade_drawer.status_good',
  'off-target': 'riven_grade_drawer.status_off_target',
  'safe-negative': 'riven_grade_drawer.status_safe_negative',
  'risky-negative': 'riven_grade_drawer.status_risky_negative',
  'missing-required': 'riven_grade_drawer.status_missing_required'
};

/** Grade breakdown for a riven badge. Preview renders it as a right-side
 * inspector; the stable profile retains the original bottom drawer. */
export default function RivenGradeDrawer({ riven, statGrade, estimate, onClose }) {
  const { t } = useUi();
  if (!riven || !statGrade) return null;
  // Per-stat letters (TASK-11): one per riven.stats entry, aligned with it;
  // null where that stat/layout has no wiki range row.
  const statLetters = ownedRivenStatLetters(riven);
  // The grader's assessment rows list positives in riven.stats order, then
  // negatives, then missing-required targets (which have no rolled value and
  // so get no letter) - walk cursors to join each row to its stat's letter.
  const positiveLetters = [];
  const negativeLetters = [];
  (riven.stats ?? []).forEach((s, i) => (s.positive ? positiveLetters : negativeLetters).push(statLetters[i] ?? null));
  let positiveCursor = 0;
  let negativeCursor = 0;
  const letterForAssessment = (a) => {
    if (a.status === 'safe-negative' || a.status === 'risky-negative') return negativeLetters[negativeCursor++] ?? null;
    if (a.status === 'good' || a.status === 'off-target') return positiveLetters[positiveCursor++] ?? null;
    return null;
  };
  const marketUrl = estimate?.weapon_url_name
    ? `https://warframe.market/auctions/search?type=riven&weapon_url_name=${encodeURIComponent(estimate.weapon_url_name)}`
    : null;
  // Preview: anchored to the route viewport's right side. Capped at 384px
  // from the sm breakpoint up (not lg) - on narrow preview windows a
  // full-width panel would cover the whole card list (TASK-130). Also tagged
  // data-riven-grade-panel so the screen's click-outside handler can tell
  // clicks inside the panel from clicks on the list underneath.
  const rootClassName = IS_PREVIEW
    ? 'absolute inset-y-0 right-0 z-40 w-full sm:max-w-sm overflow-y-auto bg-kronos-bg border-l border-white/10 shadow-[-8px_0_24px_rgba(0,0,0,0.4)]'
    : 'fixed bottom-0 left-0 right-0 z-40 bg-kronos-bg border-t border-white/10 shadow-[0_-8px_24px_rgba(0,0,0,0.4)]';
  const contentClassName = IS_PREVIEW ? 'px-5 py-5' : 'max-w-6xl mx-auto px-6 py-4';
  const assessmentClassName = IS_PREVIEW
    ? 'grid grid-cols-1 gap-2'
    : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto';

  return (
    <div className={rootClassName} data-riven-grade-panel={IS_PREVIEW ? '' : undefined}>
      <div className={contentClassName}>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Award size={16} className="text-kronos-accent" />
            <h3 className="text-sm font-black uppercase tracking-widest text-kronos-text">{riven.name}</h3>
            {statGrade.grade &&
              <span className="text-xs font-black text-kronos-accent">{statGrade.grade} · {statGrade.label}</span>
            }
          </div>
          <button onClick={onClose} className="text-kronos-dim hover:text-kronos-text text-xs font-bold uppercase">
            {t('foundry.close')}
          </button>
        </div>

        {!statGrade.grade ?
          <p className="text-xs text-kronos-dim italic">{t('riven_grade_drawer.no_curated_profile')}</p>
        :
        <>
          {statGrade.assessment.length > 0 &&
            <div className={assessmentClassName}>
              {statGrade.assessment.map((a, i) => {
                const letter = letterForAssessment(a);
                return (
                <div key={i} className="flex items-center justify-between px-3 py-2 rounded bg-kronos-bg border border-white/10">
                  <span className="text-xs text-kronos-text truncate">
                    {a.text}
                    {letter &&
                      <span className={`ml-1.5 rounded px-1 py-px text-[9px] font-black align-middle ${STAT_GRADE_COLORS[letter] || ''}`}>{letter}</span>
                    }
                  </span>
                  <span className={`text-[10px] font-bold shrink-0 ml-2 ${STATUS_STYLE[a.status] || 'text-kronos-dim'}`}>
                    {STATUS_LABEL_KEY[a.status] ? t(STATUS_LABEL_KEY[a.status]) : a.status}
                  </span>
                </div>
                );
              })}
            </div>
          }
          <p className="mt-3 text-[11px] text-kronos-dim">
            {t('riven_grade_drawer.target_combo')}{statGrade.mandatory.length > 0 ? statGrade.mandatory.join(' + ') : t('riven_grade_drawer.none_required')}
            {statGrade.optional.length > 0 && ` + ${statGrade.pickN} of [${statGrade.optional.join(', ')}]`}
            {statGrade.safeNegatives.length > 0 && ` · ${t('riven_grade_drawer.safe_negatives')}${statGrade.safeNegatives.join(', ')}`}
          </p>
          <p className="mt-3 text-[11px] text-kronos-dim">{t('riven_grade_drawer.legend_overall')}</p>
          <p className="mt-1 text-[11px] text-kronos-dim">{t('riven_grade_drawer.legend_roll')}</p>
          <p className="mt-1 text-[11px] text-kronos-dim">{t('riven_grade_drawer.legend_wanted')}</p>
        </>
        }
        {marketUrl &&
          <a
            href={marketUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex mt-3 px-3 py-1.5 rounded-lg bg-kronos-accent/10 hover:bg-kronos-accent/20 border border-kronos-accent/30 text-xs font-medium text-kronos-accent transition"
          >
            View on Warframe Market
          </a>
        }
      </div>
    </div>
  );
}
