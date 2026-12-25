import { Building2, Check, Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { Branch } from '../types.ts';

interface BranchSelectorProps {
  branches: Branch[];
  currentBranch: Branch | null;
  branchPasscodeRequired: boolean;
  canCancel: boolean;
  onSelect: (branch: Branch) => void;
  onCancel?: () => void;
}

export function BranchSelector({
  branches,
  currentBranch,
  branchPasscodeRequired,
  canCancel,
  onSelect,
  onCancel,
}: BranchSelectorProps) {
  const [chosenId, setChosenId] = useState<number>(
    currentBranch?.id ?? branches[0]?.id ?? 0
  );
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedBranch = branches.find((b) => b.id === chosenId) ?? branches[0] ?? null;

  async function handleConfirm(e: FormEvent) {
    e.preventDefault();
    if (!selectedBranch) return;
    setError(null);

    if (branchPasscodeRequired) {
      setSubmitting(true);
      try {
        await apiFetch('/api/branch/verify', {
          method: 'POST',
          body: JSON.stringify({ passcode }),
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to verify branch passcode.'
        );
        setSubmitting(false);
        return;
      }
      setSubmitting(false);
    }

    onSelect(selectedBranch);
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-slate-50">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8">
        <div className="mb-6">
          <p className="text-xs font-medium text-teal-700 mb-2">
            Minarets Pharmacy and Supermarket
          </p>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight text-balance">
            Which branch are you working in?
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Choose whether you are working at Awotan or Alapata. Every drug request
            logged here will be recorded under your selected branch, and you can
            switch branches anytime.
          </p>
        </div>

        <form onSubmit={handleConfirm} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {branches.map((branch) => {
              const isSelected = branch.id === selectedBranch?.id;
              return (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => setChosenId(branch.id)}
                  className={`flex items-start justify-between p-4 rounded-lg border text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                    isSelected
                      ? 'border-teal-700 bg-teal-50/60 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Building2 className="w-4 h-4 text-teal-700 shrink-0" />
                      <span>{branch.name}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {branch.slug === 'awotan'
                        ? 'Awotan Branch'
                        : 'Alapata Branch'}
                    </p>
                  </div>
                  {isSelected && (
                    <Check className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  )}
                </button>
              );
            })}
          </div>

          {branchPasscodeRequired && (
            <div>
              <label
                htmlFor="branch-passcode"
                className="block text-sm font-medium text-slate-700 mb-1.5"
              >
                Shared branch passcode
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="branch-passcode"
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter branch passcode"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            {canCancel && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={!selectedBranch || submitting}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {submitting ? 'Verifying...' : `Continue to ${selectedBranch?.name ?? 'Branch'}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
