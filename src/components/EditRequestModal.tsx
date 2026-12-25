import { X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api.ts';
import { COMMON_DOSAGE_FORMS, formatLagosDateTime } from '../lib/time.ts';
import {
  REQUEST_REASONS,
  type Drug,
  type DrugRequestItem,
  type RequestReason,
} from '../types.ts';
import { BrandAutocomplete } from './BrandAutocomplete.tsx';
import { DrugAutocomplete } from './DrugAutocomplete.tsx';

interface EditRequestModalProps {
  request: DrugRequestItem;
  defaultEditorLabel: string;
  onClose: () => void;
  onSaved: () => void;
}

export function EditRequestModal({
  request,
  defaultEditorLabel,
  onClose,
  onSaved,
}: EditRequestModalProps) {
  const formDatalistId = useId();
  const initialReason: RequestReason =
    request.reason === 'Not stocked' ||
    request.reason === 'Brand not available' ||
    request.reason === 'Out of stock'
      ? request.reason
      : 'Brand not available';

  const [selectedDrug, setSelectedDrug] = useState<Drug | null>({
    id: request.drugId,
    genericName: request.genericName,
    activeIngredient: request.activeIngredient,
    strength: request.strength,
    dosageForm: request.dosageForm,
    brands: [],
    source: 'catalog',
    active: true,
  });
  const [strength, setStrength] = useState(request.strength ?? '');
  const [dosageForm, setDosageForm] = useState(request.dosageForm ?? '');
  const [requestedBrandText, setRequestedBrandText] = useState(
    request.requestedBrandText ?? ''
  );
  const [reason, setReason] = useState<RequestReason>(initialReason);
  const [alternativeAccepted, setAlternativeAccepted] = useState<boolean | null>(
    request.alternativeAccepted
  );
  const [editedByLabel, setEditedByLabel] = useState(
    request.editedByLabel ?? defaultEditorLabel
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedDrug) {
      setError('Please select a drug from the catalog.');
      return;
    }

    const isBrandReason = reason === 'Brand not available';
    if (isBrandReason && !requestedBrandText.trim()) {
      setError('Enter the brand requested when "Brand not available" is selected.');
      return;
    }
    if (alternativeAccepted === null) {
      setError('Select whether an alternative was accepted (Yes or No).');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/requests/${request.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          drugId: selectedDrug.id,
          strength: strength.trim() || null,
          dosageForm: dosageForm.trim() || null,
          requestedBrandText: requestedBrandText.trim() || null,
          reason,
          alternativeAccepted,
          editedByLabel: editedByLabel.trim() || undefined,
        }),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update request.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4 py-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-request-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 shadow-xl my-auto">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <div>
            <h2
              id="edit-request-title"
              className="text-lg font-semibold text-slate-900"
            >
              Edit request #{request.id}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {request.branchName} · {formatLagosDateTime(request.createdAt)} (Africa/Lagos)
            </p>
          </div>
          <button
            type="button"
            aria-label="Close edit dialog"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <DrugAutocomplete
            selectedDrug={selectedDrug}
            onSelect={(drug) => {
              setSelectedDrug(drug);
              if (drug) {
                if (drug.strength) setStrength(drug.strength);
                if (drug.dosageForm) setDosageForm(drug.dosageForm);
              }
            }}
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Strength (optional)
              </label>
              <input
                type="text"
                maxLength={80}
                value={strength}
                onChange={(e) => setStrength(e.target.value)}
                placeholder="e.g. 500 mg"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Dosage form (optional)
              </label>
              <input
                type="text"
                list={formDatalistId}
                maxLength={80}
                value={dosageForm}
                onChange={(e) => setDosageForm(e.target.value)}
                placeholder="e.g. Tablet"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
              <datalist id={formDatalistId}>
                {COMMON_DOSAGE_FORMS.map((form) => (
                  <option key={form} value={form} />
                ))}
              </datalist>
            </div>
          </div>

          <BrandAutocomplete
            required={reason === 'Brand not available'}
            label="Brand requested"
            value={requestedBrandText}
            selectedDrug={selectedDrug}
            onChange={setRequestedBrandText}
            onDrugResolved={(drug, brandName) => {
              setSelectedDrug(drug);
              if (drug.strength) setStrength(drug.strength);
              if (drug.dosageForm) setDosageForm(drug.dosageForm);
              setRequestedBrandText(brandName);
              setError(null);
            }}
          />

          <div>
            <span className="block text-sm font-medium text-slate-700 mb-1.5">
              Reason <span className="text-red-600">*</span>
            </span>
            <div className="grid grid-cols-3 gap-2">
              {REQUEST_REASONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setReason(opt)}
                  className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-center transition-colors ${
                    reason === opt
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-slate-700 mb-1.5">
              Accepted alternative <span className="text-red-600">*</span>
            </span>
            <div className="grid grid-cols-2 gap-2.5 w-52">
              {[
                { value: true, label: 'Yes' },
                { value: false, label: 'No' },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => {
                    setAlternativeAccepted(opt.value);
                    setError(null);
                  }}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                    alternativeAccepted === opt.value
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Edited by (optional name/initials for audit trail)
            </label>
            <input
              type="text"
              maxLength={80}
              value={editedByLabel}
              onChange={(e) => setEditedByLabel(e.target.value)}
              placeholder="e.g. Pharm. Tunde"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
