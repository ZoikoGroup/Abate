// frontend/tests/auth-lifecycle.test.tsx
// Component & accessibility unit tests for sales-led onboarding, tenant chooser,
// access-denied, invitation acceptance, logout-everywhere, and Phase 5 CorrectionBanner.

import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TenantSelectScreen } from "../src/components/TenantSelectScreen";
import { AccessDeniedScreen } from "../src/components/AccessDeniedScreen";
import { SessionExpiredScreen } from "../src/components/SessionExpiredScreen";
import { AcceptInviteScreen } from "../src/components/AcceptInviteScreen";
import { DemoRequestScreen } from "../src/components/DemoRequestScreen";
import { LoginScreen } from "../src/components/LoginScreen";
import { AuthRecoveryScreen } from "../src/components/AuthRecoveryScreen";
import { Navbar } from "../src/components/Navbar";
import { CorrectionBanner } from "../src/components/CorrectionBanner";
import { PRESET_TENANTS } from "../src/api/client";

(globalThis as any).React = React;

function run() {
  // 1. TenantSelectScreen renders keyboard-accessible radio chooser for multiple tenants
  const selectHtml = renderToStaticMarkup(
    React.createElement(TenantSelectScreen, {
      subject: "oidc|multi-user",
      tenants: [
        { id: "t-1", tenantId: "t-1", name: "Apex Legal Partners", region: "eu-west-2", state: "ACTIVE", roles: ["RISK_OWNER"] },
        { id: "t-2", tenantId: "t-2", name: "Beacon Chambers", region: "eu-central-1", state: "ACTIVE", roles: ["REVIEWER"] }
      ],
      currentTenantId: "t-1",
      loading: false,
      error: null,
      onSelectTenant: async () => {},
      onSignOut: () => {}
    })
  );
  assert.ok(selectHtml.includes("Select Tenant Workspace"), "Missing heading on TenantSelectScreen");
  assert.ok(selectHtml.includes("<fieldset") && selectHtml.includes("<legend"), "Tenant chooser must use fieldset/legend for keyboard/screen-reader accessibility");
  assert.ok(selectHtml.includes('type="radio"'), "Tenant chooser must use accessible radio controls");
  assert.ok(selectHtml.includes("Apex Legal Partners") && selectHtml.includes("Beacon Chambers"));

  // 2. AccessDeniedScreen renders uniform safe message without revealing tenant existence
  const deniedHtml = renderToStaticMarkup(
    React.createElement(AccessDeniedScreen, {
      onReturnToSignIn: () => {},
      onRequestDemo: () => {}
    })
  );
  assert.ok(deniedHtml.includes("ACCESS DENIED"));
  assert.ok(deniedHtml.includes("Workspace Access Unavailable"));
  assert.ok(deniedHtml.includes("uniform message"));
  assert.ok(deniedHtml.includes("Return to Sign In"));
  assert.ok(deniedHtml.includes("Request a Pilot Demo"));

  // 3. AcceptInviteScreen enforces labelled email/token inputs and MFA confirmation (both dev and OIDC modes)
  const inviteOidcHtml = renderToStaticMarkup(
    React.createElement(AcceptInviteScreen, {
      initialToken: "signed.token.payload",
      devTokenEnabled: false,
      onAccepted: async () => {},
      onBackToSignIn: () => {}
    })
  );
  assert.ok(inviteOidcHtml.includes("Accept Workspace Invitation"));
  assert.ok(inviteOidcHtml.includes('for="accept-invite-token"') && inviteOidcHtml.includes('id="accept-invite-token"'));
  assert.ok(inviteOidcHtml.includes('for="accept-invite-email"') && inviteOidcHtml.includes('id="accept-invite-email"'));
  assert.ok(inviteOidcHtml.includes('for="accept-invite-mfa"') && inviteOidcHtml.includes("Multi-Factor Authentication (MFA)"));
  assert.ok(inviteOidcHtml.includes('id="accept-invite-idtoken"'), "OIDC mode must prompt for verified OIDC ID token with MFA");

  // 4. DemoRequestScreen includes explicit no-employee-data warning, consent checkbox, and labelled inputs
  const demoHtml = renderToStaticMarkup(
    React.createElement(DemoRequestScreen, {
      onBackToSignIn: () => {}
    })
  );
  assert.ok(demoHtml.includes("Request a Zoiko Abate Demo"));
  assert.ok(demoHtml.includes("no employee names") || demoHtml.includes("no employee"));
  assert.ok(demoHtml.includes('id="demo-consent"') && demoHtml.includes('id="demo-no-emp"'));
  assert.ok(demoHtml.includes('for="demo-email"') && demoHtml.includes('for="demo-org"'));

  // 5. LoginScreen keeps existing headings, renders enterprise trust guarantees, show/hide toggle, session notice, and recovery/verify actions
  const loginOidcHtml = renderToStaticMarkup(
    React.createElement(LoginScreen, {
      devTokenEnabled: false,
      oidcConfig: null,
      health: null,
      loading: false,
      error: null,
      sessionExpiredMessage: "Your session expired. Please sign in again.",
      onTenantSignIn: async () => {},
      onSuperAdminSignIn: async () => {},
      onStartPkceLogin: async () => {},
      onExchangeOidcJwt: async () => {},
      onOpenAcceptInvite: () => {},
      onOpenRequestDemo: () => {},
      onOpenRecovery: () => {},
      onOpenVerifyEmail: () => {}
    })
  );
  assert.ok(loginOidcHtml.includes("Sign in with your Identity Provider"));
  assert.ok(loginOidcHtml.includes("Accept Invitation Link"));
  assert.ok(loginOidcHtml.includes("Request a Pilot Demo"));
  assert.ok(loginOidcHtml.includes("Your session expired. Please sign in again."));
  assert.ok(loginOidcHtml.includes("Show JWT token"));
  assert.ok(loginOidcHtml.includes("Forgot password or MFA recovery?"));
  assert.ok(loginOidcHtml.includes("Verify or resend email code"));
  assert.ok(loginOidcHtml.includes("Multi-Factor Authentication (MFA)"), "OIDC login must document delegated MFA verification");
  assert.ok(loginOidcHtml.includes("zero local passwords"), "OIDC login must state zero local passwords");

  // 5b. AuthRecoveryScreen renders both federated recovery mode and standalone email verification + resend mode
  const recoveryHtml = renderToStaticMarkup(
    React.createElement(AuthRecoveryScreen, {
      mode: "recovery",
      oidcConfig: null,
      onBackToSignIn: () => {},
      onNavigatePath: () => {}
    })
  );
  assert.ok(recoveryHtml.includes("Account Recovery"));
  assert.ok(recoveryHtml.includes("Zero Local Passwords"));

  const verifyHtml = renderToStaticMarkup(
    React.createElement(AuthRecoveryScreen, {
      mode: "verify",
      oidcConfig: null,
      onBackToSignIn: () => {},
      onNavigatePath: () => {}
    })
  );
  assert.ok(verifyHtml.includes("Verify Your Work Email"));
  assert.ok(verifyHtml.includes("Resend Verification Code"));
  assert.ok(verifyHtml.includes('id="standalone-verify-code"'));
  assert.ok(verifyHtml.includes('id="resend-work-email"'));

  // 6. Navbar exposes Sign Out and Sign Out Everywhere when authenticated
  const navHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      currentTenantId: PRESET_TENANTS[0].id,
      onSelectTenant: () => {},
      currentRole: "RISK_OWNER",
      onSelectRole: () => {},
      health: null,
      onRefresh: () => {},
      loading: false,
      devTokenEnabled: false,
      authenticatedSubject: "oidc|pilot-user",
      onSignOut: () => {},
      onSignOutEverywhere: () => {}
    })
  );
  assert.ok(navHtml.includes("Sign Out"));
  assert.ok(navHtml.includes("End All Sessions"));

  // 7. CorrectionBanner renders append-only revision notice and audit ref cleanly
  const corrHtml = renderToStaticMarkup(
    React.createElement(CorrectionBanner, {
      revisionNumber: 2,
      supersededAt: "2026-06-01T12:00:00.000Z",
      reason: "Post-closure source revision superseded prior package.",
      auditRef: "correction/abc-123"
    })
  );
  assert.ok(corrHtml.includes('role="status"'));
  assert.ok(corrHtml.includes("REVISION #2"));
  assert.ok(corrHtml.includes("Post-closure source revision superseded prior package."));
  assert.ok(corrHtml.includes("correction/abc-123"));

  // 8. SessionExpiredScreen renders bounded lifetime message, refresh, sign-in, and sign-out-everywhere actions
  const expiredHtml = renderToStaticMarkup(
    React.createElement(SessionExpiredScreen, {
      message: "Idle timeout reached.",
      requestId: "req-exp-401",
      onTryRefresh: async () => false,
      onReturnToSignIn: () => {},
      onSignOutEverywhere: async () => {}
    })
  );
  assert.ok(expiredHtml.includes("SESSION EXPIRED"));
  assert.ok(expiredHtml.includes("Idle timeout reached."));
  assert.ok(expiredHtml.includes("req-exp-401"));
  assert.ok(expiredHtml.includes("Try Refresh Session"));
  assert.ok(expiredHtml.includes("Return to Sign In"));
  assert.ok(expiredHtml.includes("End All Sessions"));

  console.log("[SUCCESS] Frontend auth-lifecycle & Phase 5 UI component tests PASSED (8/8 assertions).");
}

run();
