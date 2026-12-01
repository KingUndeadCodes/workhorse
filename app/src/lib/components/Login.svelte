<script lang="ts">
  import { tick } from 'svelte';
  import PasswordToggle from './PasswordToggle.svelte';
  import { login, signup } from '../stores/auth';

  /** Set by App.svelte when Login is reached via the landing page, so a visitor can return to
   * it without a full reload. Unset when Login is the only unauthenticated screen. */
  export let onBack: (() => void) | undefined = undefined;

  /** Which form to open on: the landing page's "Get started" lands on signup, "Log in" on login. */
  export let initialMode: 'login' | 'signup' = 'login';
  let mode: 'login' | 'signup' = initialMode;
  let email = '';
  let password = '';
  let showPassword = false;
  let displayName = '';
  let error = '';
  let busy = false;
  let nameInput: HTMLInputElement;
  let emailInput: HTMLInputElement;
  let passwordInput: HTMLInputElement;

  $: document.title = mode === 'login' ? 'Log in — Workhorse' : 'Create an account — Workhorse';

  async function submit() {
    error = '';
    busy = true;
    try {
      if (mode === 'login') await login(email, password);
      else await signup(email, password, displayName);
    } catch (e) {
      error = e instanceof Error ? e.message : 'something went wrong';
    } finally {
      busy = false;
    }
    if (!error) return;
    // The button that was pressed was switched off meanwhile, which drops focus: put it on what there is to correct.
    await tick();
    const field = /password/i.test(error) ? passwordInput : /name/i.test(error) && !/email/i.test(error) ? nameInput : emailInput;
    field?.focus();
  }

  function toggleMode() {
    mode = mode === 'login' ? 'signup' : 'login';
    error = '';
  }
</script>

<div class="auth-screen">
  <form class="auth-card" on:submit|preventDefault={submit}>
    {#if onBack}
      <button type="button" class="link back-link" on:click={onBack}>← Back</button>
    {/if}
    <h1>{mode === 'login' ? 'Log in' : 'Create an account'}</h1>
    {#if mode === 'signup'}
      <label>
        <span>Display name</span>
        <input bind:this={nameInput} type="text" name="name" autocomplete="name" placeholder="Ada Lovelace" bind:value={displayName} required />
      </label>
    {/if}
    <label>
      <span>Email</span>
      <input bind:this={emailInput} type="email" name="email" placeholder="you@example.com" bind:value={email} required autocomplete="email" />
    </label>
    <label>
      <span id="login-password-label">Password</span>
      <span class="pw-field">
        <input bind:this={passwordInput} aria-describedby={mode === 'signup' ? 'password-rule' : undefined} type={showPassword ? 'text' : 'password'} name="password" placeholder="••••••••" bind:value={password} required minlength="8" autocomplete={mode === 'login' ? 'current-password' : 'new-password'} aria-labelledby="login-password-label" />
        <PasswordToggle bind:visible={showPassword} showLabel="Show password" hideLabel="Hide password" />
      </span>
    </label>
    {#if mode === 'signup'}<p class="hint" id="password-rule">At least 8 characters.</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button type="submit" class="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</button>
    <button type="button" class="link" on:click={toggleMode}>
      {mode === 'login' ? "Don't have an account? Sign up" : 'Already have an account? Log in'}
    </button>
  </form>
</div>

<style>
  /* The sign-in screen uses the app's own tokens, so it matches whatever theme the person chose (or their system's) and
     the same primary color as the rest of the product. The --lp-* names below are just short local aliases. Every string
     above is a literal, always in English: this screen doesn't depend on the i18n store. */
  .auth-screen {
    --lp-bg: var(--bg);
    --lp-surface: var(--surface);
    --lp-surface-2: var(--surface-2);
    --lp-border: var(--border);
    --lp-text: var(--text);
    --lp-text-2: var(--text-2);
    --lp-accent: var(--primary);
    --lp-accent-on: var(--primary-on);
    --lp-critical: var(--critical);
  }
  .auth-screen {
    height: 100vh;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--lp-bg);
  }
  .auth-card {
    width: min(440px, calc(100vw - 32px));
    display: flex;
    flex-direction: column;
    gap: 20px;
    background: var(--lp-surface);
    border: 1px solid var(--lp-border);
    border-radius: 16px;
    padding: 40px;
  }
  h1 {
    font-size: 22px;
    font-weight: 700;
    color: var(--lp-text);
    margin: 0 0 6px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 7px;
    font-size: var(--fs-lg);
    color: var(--lp-text-2);
  }
  input {
    font-size: var(--fs-lg);
    padding: 12px 14px;
    border-radius: var(--r-md);
    border: 1px solid var(--lp-border);
    background: var(--lp-surface-2);
    color: var(--lp-text);
  }
  .pw-field { position: relative; display: flex; }
  .pw-field input { flex: 1; min-width: 0; padding-right: 46px; }
  input:focus-visible {
    outline: 2px solid var(--lp-accent);
    outline-offset: 1px;
  }
  .hint { margin: -6px 0 0; font-size: var(--fs-xs); color: var(--text-2); }
  .error {
    font-size: var(--fs-md);
    color: var(--lp-critical);
    margin: 0;
  }
  button.primary {
    margin-top: 6px;
    padding: 13px 0;
    border-radius: var(--r-md);
    border: none;
    background: var(--lp-accent);
    color: var(--lp-accent-on);
    font-size: var(--fs-lg);
    font-weight: 600;
    cursor: pointer;
  }
  button.primary:disabled {
    opacity: 0.6;
    cursor: default;
  }
  button.link {
    background: none;
    border: none;
    color: var(--lp-text-2);
    font-size: var(--fs-lg);
    cursor: pointer;
    padding: 0;
  }
  button.link:hover {
    color: var(--lp-accent);
  }
  .back-link {
    align-self: flex-start;
    margin-bottom: 2px;
  }

  @media (max-width: 480px) {
    .auth-card { padding: 24px 20px; gap: 16px; }
    h1 { font-size: var(--fs-xl); }
    label { font-size: var(--fs-md); }
    input { padding: 11px 12px; }
    button.primary { padding: 12px 0; font-size: var(--fs-lg); }
    button.link { padding: 12px 0; font-size: var(--fs-lg); }
  }
</style>
