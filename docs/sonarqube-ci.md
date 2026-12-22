# SonarQube Cloud CI

In the linked SonarQube Cloud project, turn off **Automatic Analysis** before running CI analysis. Leave the existing Sonar way quality gate in place.

The GitHub repository is bound to organization `krishna18113` and project `Krishna18113_zombie-night`. The organization has enabled secretless analysis. The scan job exchanges GitHub's OIDC identity for a short-lived, project-scoped credential immediately before scanning. No repository secret or variable is required.

CI runs typecheck, lint, tests, and Vitest coverage on pull requests and `main`. Only the separate `main` scan job has OIDC permission. It downloads the report from the checks job into `coverage/lcov.info`; the scanner imports it using the root `sonar-project.properties` and waits for the quality gate. After disabling automatic analysis, run **CI** on `main` from the Actions tab or push a commit. Check the Cloud analysis and gate for that same commit SHA.

## Phase 6 branch scan status

The checked-in workflow allows `phase6-night-clerk`, grants OIDC permission there, and passes `sonar.branch.name` to the scanner. These are configuration facts, not evidence that OIDC succeeded or that the project's plan accepts that branch analysis. Retrieve the failed scanner job for commit `1adc804` before changing the branch scan configuration. Compare the failing step (OIDC exchange, scanner submission, or quality-gate wait) and retain the exact error; do not infer the cause from the branch flag alone. Frontend TSX is included in local LCOV scope; including a file does not imply that tests execute it. The candidate gate remains separate from the main project gate.

## Local Tirion access

CI OIDC does not authenticate Tirion. Add SonarQube in `/config mcp-servers` and use the hosted MCP OAuth sign-in if offered. For a local stdio server instead, create a SonarQube Cloud user token for an account that can read the project. Supply it as `SONARQUBE_TOKEN` through private local credential configuration, not in GitHub Secrets, a tracked file, or chat. `SONARQUBE_READ_ONLY=true` restricts that server to read operations. Once connected, use `/mcp` to confirm that the issues and quality-gate tools are available.
