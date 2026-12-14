import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SlackLoginModal } from './SlackLoginModal';
import { AuthProvider } from '../../context/AuthContext';
import { useAuth } from '../../hooks/useAuth';

describe('SlackLoginModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <SlackLoginModal isOpen={false} onClose={vi.fn()} onLoginSuccess={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('validates email format before calling the API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<SlackLoginModal isOpen={true} onClose={vi.fn()} onLoginSuccess={vi.fn()} />);

    const emailInput = screen.getByLabelText(/Slack Account Email/i);
    fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
    fireEvent.blur(emailInput);

    expect(await screen.findByRole('alert')).toHaveTextContent(/valid email address/i);

    fireEvent.click(screen.getByRole('button', { name: /Send Code to Slack/i }));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('completes full 2-step login flow for an already-linked member', async () => {
    const onClose = vi.fn();
    const onLoginSuccess = vi.fn();

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          message: 'If that email matches an active F3 RVA Slack account, a code was sent.',
          expiresIn: 600,
          resendCooldownSeconds: 60,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          isLinked: true,
          accessToken: 'jwt-member-token',
          expiresIn: 5184000,
          user: {
            memberId: 10,
            f3Name: 'Splinter',
            slackUserId: 'U_SPLINTER',
            role: 'admin',
            roles: ['admin', 'member'],
          },
        }),
      } as Response);

    render(<SlackLoginModal isOpen={true} onClose={onClose} onLoginSuccess={onLoginSuccess} />);

    // Step 1: Enter email and request code
    fireEvent.change(screen.getByLabelText(/Slack Account Email/i), {
      target: { value: 'splinter@f3rva.org' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send Code to Slack/i }));

    // Step 2: Confirm info banner, cooldown button, and sanitize pasted code with hyphens/spaces
    expect(await screen.findByRole('status')).toHaveTextContent(/code was sent/i);
    expect(screen.getByRole('button', { name: /Resend code \(60s\)/i })).toBeDisabled();

    const codeInput = screen.getByLabelText(/6-Digit Verification Code/i);
    fireEvent.change(codeInput, { target: { value: ' 123-456 ' } });
    expect(codeInput).toHaveValue('123456');

    fireEvent.click(screen.getByRole('button', { name: /Verify & Sign In/i }));

    await waitFor(() => {
      expect(onLoginSuccess).toHaveBeenCalledWith(
        'jwt-member-token',
        5184000,
        expect.objectContaining({ f3Name: 'Splinter', role: 'admin' })
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('transitions to LinkProfileModal when Slack user is not yet linked', async () => {
    const onClose = vi.fn();
    const onLoginSuccess = vi.fn();

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          message: 'Code sent.',
          expiresIn: 600,
          resendCooldownSeconds: 60,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          isLinked: false,
          tempToken: 'temp-link-token',
          slackUser: {
            slackUserId: 'U_DINGO',
            slackTeamId: 'T_RVA',
            displayName: 'Dingo',
          },
          suggestedMember: {
            memberId: 25,
            f3Name: 'Dingo',
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ memberId: 25, f3Name: 'Dingo' }],
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          isLinked: true,
          accessToken: 'linked-jwt-token',
          expiresIn: 5184000,
          user: { memberId: 25, f3Name: 'Dingo', slackUserId: 'U_DINGO', role: 'member' },
        }),
      } as Response);

    render(<SlackLoginModal isOpen={true} onClose={onClose} onLoginSuccess={onLoginSuccess} />);

    fireEvent.change(screen.getByLabelText(/Slack Account Email/i), {
      target: { value: 'dingo@f3rva.org' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send Code to Slack/i }));

    const codeInput = await screen.findByLabelText(/6-Digit Verification Code/i);
    fireEvent.change(codeInput, { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify & Sign In/i }));

    // LinkProfileModal should now be visible with suggested match
    expect(await screen.findByText(/Link Your Slack Profile/i)).toBeInTheDocument();
    expect(screen.getAllByText(/ID #25/i).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /Confirm & Log In/i }));

    await waitFor(() => {
      expect(onLoginSuccess).toHaveBeenCalledWith(
        'linked-jwt-token',
        5184000,
        expect.objectContaining({ memberId: 25, f3Name: 'Dingo' })
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('handles resend cooldown countdown, back navigation, and verification errors', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          message: 'Code sent.',
          expiresIn: 600,
          resendCooldownSeconds: 2,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          message: 'New code sent.',
          expiresIn: 600,
          resendCooldownSeconds: 60,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          errorCode: 4011,
          errorMessage: 'Invalid or expired verification code.',
        }),
      } as Response);

    render(<SlackLoginModal isOpen={true} onClose={vi.fn()} onLoginSuccess={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/Slack Account Email/i), {
      target: { value: 'pax@f3rva.org' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send Code to Slack/i }));

    expect(await screen.findByRole('button', { name: /Resend code \(2s\)/i })).toBeDisabled();

    // Advance cooldown timer by 2 seconds
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });

    const resendBtn = screen.getByRole('button', { name: /^Resend code$/i });
    expect(resendBtn).not.toBeDisabled();
    fireEvent.click(resendBtn);
    expect(await screen.findByRole('status')).toHaveTextContent(/New code sent/i);

    // Incomplete code shows client validation error
    fireEvent.change(screen.getByLabelText(/6-Digit Verification Code/i), {
      target: { value: '123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify & Sign In/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/6-digit numeric verification code/i);

    // Invalid 6-digit code displays backend error message
    fireEvent.change(screen.getByLabelText(/6-Digit Verification Code/i), {
      target: { value: '000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify & Sign In/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid or expired verification code/i);

    // Switch back to email step
    fireEvent.click(screen.getByRole('button', { name: /Use a different email/i }));
    expect(screen.getByLabelText(/Slack Account Email/i)).toBeInTheDocument();
  });

  it('opens from AuthProvider via openLoginModal()', async () => {
    const TriggerButton: React.FC = () => {
      const { openLoginModal } = useAuth();
      return (
        <button type="button" onClick={() => openLoginModal?.()}>
          Open Modal
        </button>
      );
    };

    render(
      <AuthProvider>
        <TriggerButton />
      </AuthProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Open Modal/i }));
    expect(await screen.findByLabelText(/Slack Account Email/i)).toBeInTheDocument();
  });
});
