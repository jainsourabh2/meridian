import React, { useEffect, useState } from 'react';
import { RotateCcw, Sliders } from 'lucide-react';
import {
  SCORING_PILLARS,
  SCORING_PRESETS,
  normalizeScoringWeights,
  resolveScoringProfile,
} from '../utils/valuationAndFactors';

export default function ScoringProfileBar({ scoringProfile, onSaveProfile, compact = false }) {
  const resolved = resolveScoringProfile(scoringProfile);
  const [openCustom, setOpenCustom] = useState(false);
  const [draftWeights, setDraftWeights] = useState(resolved.weights);

  const weightsKey = SCORING_PILLARS.map((p) => resolved.weights[p.key] ?? 0).join(',');
  useEffect(() => {
    setDraftWeights(resolved.weights);
  }, [resolved.preset, weightsKey]);

  const draftSum = SCORING_PILLARS.reduce((acc, p) => acc + (Number(draftWeights[p.key]) || 0), 0);

  const selectPreset = (presetId) => {
    const preset = SCORING_PRESETS[presetId];
    if (!preset) return;
    setDraftWeights({ ...preset.weights });
    onSaveProfile?.({ preset: presetId, weights: { ...preset.weights } });
  };

  const handleSlider = (key, val) => {
    setDraftWeights((prev) => ({ ...prev, [key]: Number(val) }));
  };

  const applyCustom = () => {
    const norm = normalizeScoringWeights(draftWeights);
    setDraftWeights(norm);
    onSaveProfile?.({ preset: 'custom', weights: norm });
  };

  const normalizedPreview = normalizeScoringWeights(draftWeights);

  return (
    <div className={`scoring-bar ${compact ? 'compact' : ''}`}>
      <div className="scoring-bar-top">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)', fontWeight: 600 }}>
          <Sliders size={13} /> Scoring Profile:
        </span>
        <div className="pill-row">
          {Object.values(SCORING_PRESETS).map((p) => (
            <button
              key={p.id}
              type="button"
              className={`chip ${resolved.preset === p.id ? 'active' : ''}`}
              aria-pressed={resolved.preset === p.id}
              title={p.desc}
              onClick={() => selectPreset(p.id)}
            >
              {p.label.replace('Meridian ', '')}
            </button>
          ))}
          <button
            type="button"
            className={`chip ${resolved.preset === 'custom' || openCustom ? 'active' : ''}`}
            aria-expanded={openCustom}
            onClick={() => setOpenCustom((v) => !v)}
          >
            {resolved.preset === 'custom' ? 'Custom Active' : 'Tune Weights'}
          </button>
        </div>
      </div>

      {openCustom && (
        <div className="scoring-custom-drawer">
          <div className="scoring-sliders-grid">
            {SCORING_PILLARS.map((p) => (
              <label key={p.key} className="scoring-slider-item">
                <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)' }}>
                  <span>
                    <strong>{p.label}</strong>
                    <span className="muted" style={{ marginLeft: 4 }}>({p.group === 'fund' ? 'F' : 'T'})</span>
                  </span>
                  <span className="num" style={{ fontWeight: 600 }}>{normalizedPreview[p.key]}%</span>
                </span>
                <input
                  type="range"
                  min="0"
                  max="60"
                  step="1"
                  value={draftWeights[p.key] ?? p.defaultWt}
                  onChange={(e) => handleSlider(p.key, e.target.value)}
                />
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 8, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {draftSum <= 0
                ? 'All sliders at 0 — applying resets to Balanced 60/40.'
                : 'Weights auto-normalize to 100%. Saved to your Meridian profile across Portfolio & Indices.'}
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '4px 9px', fontSize: 'var(--text-xs)' }}
                onClick={() => selectPreset('balanced')}
              >
                <RotateCcw size={12} /> Reset 60/40
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: '4px 11px', fontSize: 'var(--text-xs)' }}
                onClick={applyCustom}
              >
                Apply Custom Weights
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
