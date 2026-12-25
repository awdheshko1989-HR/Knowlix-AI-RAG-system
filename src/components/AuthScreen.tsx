import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Lock, X } from 'lucide-react';
import type {
  OccupationDomain,
  SystemCapabilities,
  UserPublic,
  UserSettings,
} from '../../shared/types.ts';
import { OCCUPATION_OPTIONS, apiRequest, setSessionToken } from '../lib/api.ts';
import { AiOrb } from './AiOrb.tsx';
import { KnowlixLogo } from './KnowlixLogo.tsx';

interface AuthScreenProps {
  capabilities: SystemCapabilities | null;
  onAuthenticated: (user: UserPublic, settings: UserSettings) => void;
}

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export const AuthScreen: React.FC<AuthScreenProps> = ({ capabilities, onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [occupation, setOccupation] = useState<OccupationDomain>('general');
  const [organization, setOrganization] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [policyModal, setPolicyModal] = useState<'privacy' | 'terms' | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);

    try {
      if (mode === 'register') {
        const res = await apiRequest<{
          token: string;
          user: UserPublic;
          settings: UserSettings;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, occupation, organization }),
        });
        setSessionToken(res.token);
        onAuthenticated(res.user, res.settings);
      } else if (mode === 'login') {
        const res = await apiRequest<{
          token: string;
          user: UserPublic;
          settings: UserSettings;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setSessionToken(res.token);
        onAuthenticated(res.user, res.settings);
      } else if (mode === 'forgot') {
        const res = await apiRequest<{
          message: string;
          resetToken?: string;
          localModeResetAvailable?: boolean;
        }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setInfo(res.message);
        if (res.resetToken) {
          setResetToken(res.resetToken);
          setMode('reset');
        }
      } else if (mode === 'reset') {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, newPassword }),
        });
        setInfo(res.message);
        setPassword('');
        setMode('login');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full knowlix-canvas relative overflow-hidden flex items-center justify-center p-4 sm:p-8 lg:p-10">
      <div className="knowlix-sparkles fixed inset-0" aria-hidden="true" />

      <div className="relative z-10 w-full max-w-[1060px] grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Futuristic Glass Brand Panel */}
        <section className="hidden lg:flex lg:col-span-6 glass-panel rounded-[32px] p-10 flex-col justify-between">
          <div className="flex items-center gap-3">
            <KnowlixLogo size={38} />
            <div>
              <span className="font-display text-[22px] font-extrabold tracking-tight text-[#26334A] dark:text-[#F4F6FF]">
                Knowlix AI
              </span>
              <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
                Universal Knowledge Assistant
              </p>
            </div>
          </div>

          <div className="my-8 flex flex-col items-start gap-6">
            <AiOrb size="lg" />
            <div className="space-y-3">
              <h1 className="font-display text-[36px] leading-[1.12] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                Your calm, luminous workspace for verified knowledge.
              </h1>
              <p className="text-[15px] leading-relaxed text-[#46556F] dark:text-[#BAC5E2] max-w-[38ch]">
                Organize SOPs, specs, spreadsheets, scans, notes, and web references inside isolated workspaces — and get answers backed by real excerpts.
              </p>
            </div>

            <div className="space-y-2.5 text-[13.5px] text-[#26334A] dark:text-[#EEF2FF]">
              {[
                'Multi-occupation workspaces with owner, admin, editor, and viewer roles',
                'Hybrid semantic + keyword retrieval with strict excerpt verification',
                'English, हिन्दी, and Hinglish responses preserving figures and units',
              ].map((line) => (
                <div key={line} className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5] shrink-0" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>

          <p className="text-[12px] text-[#52607A] dark:text-[#9DA9C9]">
            Assistive workspace only — does not replace qualified professional judgment or certification.
          </p>
        </section>

        {/* Right Floating Glass Authentication Card */}
        <section className="lg:col-span-6 glass-strong rounded-[32px] p-7 sm:p-10 flex flex-col justify-center">
          <div className="flex items-center gap-2.5 mb-6 lg:hidden">
            <KnowlixLogo size={34} />
            <span className="font-display text-[22px] font-extrabold text-[#26334A] dark:text-[#F4F6FF]">
              Knowlix AI
            </span>
          </div>

          <div className="mb-6">
            <h2 className="font-display text-[28px] font-bold text-[#26334A] dark:text-[#F4F6FF] tracking-tight">
              {mode === 'register' && 'Create your workspace'}
              {mode === 'login' && 'Welcome back'}
              {mode === 'forgot' && 'Reset your password'}
              {mode === 'reset' && 'Choose a new password'}
            </h2>
            <p className="mt-1.5 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
              {mode === 'register' && 'Includes a fictional operations sample workspace so you can explore right away.'}
              {mode === 'login' && 'Sign in to access your private workspaces, sources, and cited briefs.'}
              {mode === 'forgot' && 'Enter your email address to start password recovery.'}
              {mode === 'reset' && 'Enter a strong password of at least 8 characters.'}
            </p>
          </div>

          {(mode === 'register' || mode === 'login') && (
            <div className="mb-6 grid grid-cols-2 rounded-full glass-sub p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setInfo(null);
                }}
                className={`rounded-full py-2 text-[13.5px] font-semibold transition-all cursor-pointer ${
                  mode === 'register'
                    ? 'btn-electric'
                    : 'text-[#46556F] dark:text-[#BAC5E2] hover:text-[#26334A] dark:hover:text-white'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setInfo(null);
                }}
                className={`rounded-full py-2 text-[13.5px] font-semibold transition-all cursor-pointer ${
                  mode === 'login'
                    ? 'btn-electric'
                    : 'text-[#46556F] dark:text-[#BAC5E2] hover:text-[#26334A] dark:hover:text-white'
                }`}
              >
                Sign In
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA]"
            >
              {error}
            </div>
          )}
          {info && (
            <div
              role="status"
              className="mb-4 rounded-2xl border border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/85 px-4 py-3 text-[13px] text-[#0F766E] dark:text-[#85DDD5]"
            >
              {info}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="fullName" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Hannah Lindqvist"
                    className="w-full glass-input rounded-2xl px-4 py-2.5 text-[14px]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="occupation" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">
                      Primary Field
                    </label>
                    <select
                      id="occupation"
                      value={occupation}
                      onChange={(e) => setOccupation(e.target.value as OccupationDomain)}
                      className="w-full glass-input rounded-2xl px-3.5 py-2.5 text-[13.5px]"
                    >
                      {OCCUPATION_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value} className="bg-white text-[#26334A]">
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="organization" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">
                      Team / Org (optional)
                    </label>
                    <input
                      id="organization"
                      type="text"
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                      placeholder="Department or firm"
                      className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
                    />
                  </div>
                </div>
              </>
            )}

            {mode !== 'reset' && (
              <div>
                <label htmlFor="email" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">
                  Email Address
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.com"
                  className="w-full glass-input rounded-2xl px-4 py-2.5 text-[14px]"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="password" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF]">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError(null);
                        setInfo(null);
                      }}
                      className="text-[12.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                  className="w-full glass-input rounded-2xl px-4 py-2.5 text-[14px]"
                />
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label htmlFor="resetToken" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">
                    Reset Token
                  </label>
                  <input
                    id="resetToken"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="w-full glass-input rounded-2xl px-4 py-2.5 text-[12px] font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="newPassword" className="block text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">
                    New Password
                  </label>
                  <input
                    id="newPassword"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full glass-input rounded-2xl px-4 py-2.5 text-[14px]"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-electric w-full inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-[14px] font-semibold disabled:opacity-60 cursor-pointer"
            >
              {busy
                ? 'Please wait…'
                : mode === 'register'
                ? 'Create Account & Open Workspace'
                : mode === 'login'
                ? 'Sign In'
                : mode === 'forgot'
                ? 'Send Recovery Instructions'
                : 'Update Password'}
              {!busy && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          {(mode === 'forgot' || mode === 'reset') && (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setInfo(null);
              }}
              className="mt-4 text-[13px] font-medium text-[#52607A] dark:text-[#BAC5E2] hover:text-[#536DFE] underline cursor-pointer self-start"
            >
              Back to sign in
            </button>
          )}

          <div className="mt-6 flex items-start gap-2 text-[12px] text-[#52607A] dark:text-[#9DA9C9] leading-relaxed">
            <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#536DFE] dark:text-[#85DDD5]" />
            <span>
              Upload only data you are authorized to process. Sessions stay in browser memory. Review our{' '}
              <button type="button" onClick={() => setPolicyModal('privacy')} className="underline hover:text-[#536DFE] cursor-pointer">
                Privacy Notice
              </button>{' '}
              and{' '}
              <button type="button" onClick={() => setPolicyModal('terms')} className="underline hover:text-[#536DFE] cursor-pointer">
                Terms
              </button>
              . Contact: {capabilities?.operatorContact || 'support@knowlix.example'}.
            </span>
          </div>
        </section>
      </div>

      {policyModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18203B]/45 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-lg glass-strong rounded-[28px] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[19px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                {policyModal === 'privacy' ? 'Privacy Notice' : 'Terms of Responsible Use'}
              </h3>
              <button
                type="button"
                onClick={() => setPolicyModal(null)}
                aria-label="Close"
                className="p-1.5 rounded-full hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {policyModal === 'privacy' ? (
              <div className="space-y-2.5 text-[13.5px] leading-relaxed text-[#46556F] dark:text-[#CBD5E1]">
                <p>
                  Knowlix AI stores uploaded files privately per workspace and restricts access to authorized workspace members. Secrets and document contents are never written to application logs.
                </p>
                <p>
                  You can export your account data or permanently delete your account and owned workspaces at any time inside Settings. Analytics are disabled by default.
                </p>
                <p>
                  This self-hosted starter application does not claim independent GDPR, HIPAA, or SOC 2 certification. Operators should configure Supabase Auth, RLS, backups, and legal notices for their region before serving external users.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 text-[13.5px] leading-relaxed text-[#46556F] dark:text-[#CBD5E1]">
                <p>
                  Knowlix AI is an assistive knowledge tool designed to help you locate, summarize, and compare authorized workplace documents. It does not replace qualified professional judgment, licensing, or certification.
                </p>
                <p>
                  Always upload only documents and public URLs you have permission to use, and verify safety limits, financial figures, clinical administration procedures, and contractual obligations against original approved records.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
