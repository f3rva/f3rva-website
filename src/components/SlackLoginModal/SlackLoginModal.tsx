import React, { useState, useEffect, useRef, useId, useCallback } from 'react';
import { FaSlack } from 'react-icons/fa';
import { config } from '../../config';
import {
  AuthUserProfile,
  MemberSummary,
  SlackAuthResponse,
  SlackCodeSentResponse,
  ApiErrorResponse,
} from '../../types/bigdata';
import { LinkProfileModal } from '../LinkProfileModal';
import './SlackLoginModal.css';

export interface SlackLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: (token: string, expiresIn: number, user: AuthUserProfile) => void;
}

interface PendingLinkState {
  tempToken: string;
  slackDisplayName: string;
  suggestedMember: MemberSummary | null;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const SlackLoginModal: React.FC<SlackLoginModalProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
}) => {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const emailId = `${baseId}-email`;
  const emailHintId = `${baseId}-email-hint`;
  const codeId = `${baseId}-code`;
  const codeHintId = `${baseId}-code-hint`;
  const errorId = `${baseId}-error`;

  const [step, setStep] = useState<'email' | 'code' | 'link'>('email');
  const [email, setEmail] = useState<string>('');
  const [emailTouched, setEmailTouched] = useState<boolean>(false);
  const [code, setCode] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState<number>(0);
  const [pendingLink, setPendingLink] = useState<PendingLinkState | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef<boolean>(false);

  // Reset modal wizard state each time it opens
  useEffect(() => {
    if (isOpen) {
      setStep('email');
      setEmail('');
      setEmailTouched(false);
      setCode('');
      setSubmitting(false);
      setError(null);
      setInfoMessage(null);
      setCooldown(0);
      setPendingLink(null);
    }
  }, [isOpen]);

  // Synchronize native <dialog> modal lifecycle with React state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const shouldShowNativeDialog = isOpen && step !== 'link';

    if (shouldShowNativeDialog) {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
    } else {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          dialog.close();
        }
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [isOpen, step]);

  // Focus active step's primary input on open and step transitions
  useEffect(() => {
    if (!isOpen) return;
    if (step === 'email') {
      emailInputRef.current?.focus();
    } else if (step === 'code') {
      codeInputRef.current?.focus();
    }
  }, [isOpen, step]);

  // Tick down resend cooldown timer once per second
  useEffect(() => {
    if (!isOpen || cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, cooldown]);

  const handleDismiss = useCallback(() => {
    if (submitting) return;
    onClose();
  }, [submitting, onClose]);

  const isPointerOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>): boolean => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    if (e.clientX === 0 && e.clientY === 0) return false;
    const rect = dialog.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }
    pressedOutsideRef.current = isPointerOutsideDialog(e);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }
    if (pressedOutsideRef.current && isPointerOutsideDialog(e) && !submitting) {
      pressedOutsideRef.current = false;
      onClose();
    } else {
      pressedOutsideRef.current = false;
    }
  };

  const sendVerificationCode = async (targetEmail: string): Promise<boolean> => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), config.apiTimeoutMs);

    try {
      const response = await fetch(`${config.apiBaseUrl}/v2/auth/slack/request-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errData: Partial<ApiErrorResponse> = await response.json().catch(() => ({}));
        throw new Error(errData.errorMessage || 'Unable to send verification code. Please try again.');
      }

      const data: SlackCodeSentResponse = await response.json();
      setInfoMessage(data.message);
      setCooldown(data.resendCooldownSeconds || 60);
      return true;
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Request timed out while contacting Slack authentication. Please try again.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to send verification code.');
      }
      return false;
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const handleRequestCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedEmail = email.trim();

    if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
      setError('Please enter a valid email address associated with your F3 RVA Slack account.');
      emailInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    const sent = await sendVerificationCode(trimmedEmail);
    setSubmitting(false);

    if (sent) {
      setCode('');
      setStep('code');
    }
  };

  const handleResendCode = async () => {
    if (submitting || cooldown > 0) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return;

    setSubmitting(true);
    setError(null);
    await sendVerificationCode(trimmedEmail);
    setSubmitting(false);
    codeInputRef.current?.focus();
  };

  const handleVerifyCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    const cleanCode = code.trim();

    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Please enter the 6-digit numeric verification code from your Slack DM.');
      codeInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), config.apiTimeoutMs);

    try {
      const response = await fetch(`${config.apiBaseUrl}/v2/auth/slack/verify-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail, code: cleanCode }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errData: Partial<ApiErrorResponse> = await response.json().catch(() => ({}));
        throw new Error(
          errData.errorMessage || 'Invalid or expired verification code. Please try again.'
        );
      }

      const data: SlackAuthResponse = await response.json();

      if (data.isLinked && data.accessToken && data.user) {
        onLoginSuccess(data.accessToken, data.expiresIn || 5184000, data.user);
        onClose();
      } else if (!data.isLinked && data.tempToken) {
        setPendingLink({
          tempToken: data.tempToken,
          slackDisplayName:
            data.slackUser?.displayName ||
            data.slackUser?.realName ||
            data.user?.f3Name ||
            'Slack User',
          suggestedMember: data.suggestedMember || null,
        });
        setStep('link');
      } else {
        throw new Error('Unexpected authentication response received.');
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Verification request timed out. Please try again.');
      } else {
        setError(err instanceof Error ? err.message : 'Verification failed.');
      }
      codeInputRef.current?.focus();
    } finally {
      window.clearTimeout(timeoutId);
      setSubmitting(false);
    }
  };

  const handleBackToEmail = () => {
    if (submitting) return;
    setError(null);
    setCode('');
    setStep('email');
  };

  if (!isOpen) return null;

  if (step === 'link' && pendingLink) {
    return (
      <LinkProfileModal
        isOpen={true}
        tempToken={pendingLink.tempToken}
        slackDisplayName={pendingLink.slackDisplayName}
        suggestedMember={pendingLink.suggestedMember}
        onSuccess={(token, expiresIn, user) => {
          onLoginSuccess(token, expiresIn, user);
          onClose();
        }}
        onCancel={onClose}
      />
    );
  }

  const dialogExtraAttrs: Record<string, string> = { closedby: 'any' };

  return (
    <dialog
      ref={dialogRef}
      className="slack-login-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (submitting) {
          e.preventDefault();
        }
      }}
      onClose={() => {
        if (step !== 'link') {
          if (dialogRef.current) {
            dialogRef.current.returnValue = '';
          }
          onClose();
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      {...dialogExtraAttrs}
    >
      <div className="slack-login-header">
        <div className="slack-login-title-group">
          <FaSlack className="slack-login-header-icon" aria-hidden="true" />
          <h1 id={titleId} className="slack-login-title">
            Sign in with Slack
          </h1>
        </div>
        <button
          type="button"
          className="slack-login-close-btn"
          onClick={handleDismiss}
          aria-label="Close sign-in dialog"
          disabled={submitting}
        >
          ×
        </button>
      </div>

      {step === 'email' && (
        <form
          className="slack-login-form"
          method="POST"
          action={`${config.apiBaseUrl}/v2/auth/slack/request-code`}
          onSubmit={handleRequestCode}
          aria-labelledby={titleId}
          noValidate
        >
          <div className="slack-login-body">
            {error && (
              <div id={errorId} className="slack-login-alert-error" role="alert">
                {error}
              </div>
            )}

            <div className="slack-login-field">
              <label htmlFor={emailId} className="slack-login-label">
                Slack Account Email <span aria-hidden="true">*</span>
              </label>
              <p id={emailHintId} className="slack-login-hint">
                Enter the email address associated with your F3 RVA Slack account. We&apos;ll send a
                6-digit verification code directly to your Slack DMs.
              </p>
              <input
                ref={emailInputRef}
                id={emailId}
                name="email"
                type="email"
                className="slack-login-input"
                autoComplete="email"
                inputMode="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                onBlur={() => {
                  if (email.trim()) {
                    setEmailTouched(true);
                    if (!EMAIL_PATTERN.test(email.trim())) {
                      setError(
                        'Please enter a valid email address associated with your F3 RVA Slack account.'
                      );
                    }
                  }
                }}
                aria-describedby={error ? `${emailHintId} ${errorId}` : emailHintId}
                aria-invalid={Boolean(error || (emailTouched && email.trim() && !EMAIL_PATTERN.test(email.trim())))}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div className="slack-login-footer">
            <button
              type="button"
              className="slack-login-btn-secondary"
              onClick={handleDismiss}
              disabled={submitting}
            >
              Cancel
            </button>
            <button type="submit" className="slack-login-btn-primary" disabled={submitting}>
              {submitting ? 'Sending Code...' : 'Send Code to Slack'}
            </button>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form
          className="slack-login-form"
          method="POST"
          action={`${config.apiBaseUrl}/v2/auth/slack/verify-code`}
          onSubmit={handleVerifyCode}
          aria-labelledby={titleId}
          noValidate
        >
          <div className="slack-login-body">
            {infoMessage && (
              <div className="slack-login-alert-info" role="status">
                {infoMessage}
              </div>
            )}

            {error && (
              <div id={errorId} className="slack-login-alert-error" role="alert">
                {error}
              </div>
            )}

            <div className="slack-login-field">
              <label htmlFor={codeId} className="slack-login-label">
                6-Digit Verification Code <span aria-hidden="true">*</span>
              </label>
              <p id={codeHintId} className="slack-login-hint">
                Open Slack and check your Direct Messages for your 6-digit code for{' '}
                <strong>{email.trim()}</strong> (expires in 10 minutes).
              </p>
              <input
                ref={codeInputRef}
                id={codeId}
                name="code"
                type="text"
                className="slack-login-input slack-login-otp-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                pattern="\d{6}"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(digitsOnly);
                  if (error) setError(null);
                }}
                aria-describedby={error ? `${codeHintId} ${errorId}` : codeHintId}
                aria-invalid={Boolean(error)}
                disabled={submitting}
                required
              />
            </div>

            <div className="slack-login-secondary-actions">
              <button
                type="button"
                className="slack-login-link-btn"
                onClick={handleBackToEmail}
                disabled={submitting}
              >
                ← Use a different email
              </button>
              <button
                type="button"
                className="slack-login-link-btn"
                onClick={handleResendCode}
                disabled={submitting || cooldown > 0}
              >
                {cooldown > 0 ? `Resend code (${cooldown}s)` : 'Resend code'}
              </button>
            </div>
          </div>

          <div className="slack-login-footer">
            <button
              type="button"
              className="slack-login-btn-secondary"
              onClick={handleDismiss}
              disabled={submitting}
            >
              Cancel
            </button>
            <button type="submit" className="slack-login-btn-primary" disabled={submitting}>
              {submitting ? 'Verifying...' : 'Verify & Sign In'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
};

export default SlackLoginModal;
