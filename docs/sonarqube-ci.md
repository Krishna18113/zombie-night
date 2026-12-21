# SonarQube Cloud CI

In the linked SonarQube Cloud project, turn off **Automatic Analysis** before running CI analysis. Leave the existing Sonar way quality gate in place.

The GitHub repository is bound to organization `krishna18113` and project `Krishna18113_zombie-night`. The organization has enabled secretless analysis. The scan job exchanges GitHub's OIDC identity for a short-lived, project-scoped credential immediately before scanning. No repository secret or variable is required.

CI runs typecheck, lint, tests, and Vitest coverage on pull requests and `main`. Only the separate `main` scan job has OIDC permission. It downloads the report from the checks job into `coverage/lcov.info`; the scanner imports it using the root `sonar-project.properties` and waits for the quality gate. After disabling automatic analysis, run **CI** on `main` from the Actions tab or push a commit. Check the Cloud analysis and gate for that same commit SHA.

## Local Tirion access

CI OIDC does not authenticate Tirion. Add SonarQube in `/config mcp-servers` and use the hosted MCP OAuth sign-in if offered. For a local stdio server instead, create a SonarQube Cloud user token for an account that can read the project. Supply it as `SONARQUBE_TOKEN` through private local credential configuration, not in GitHub Secrets, a tracked file, or chat. `SONARQUBE_READ_ONLY=true` restricts that server to read operations. Once connected, use `/mcp` to confirm that the issues and quality-gate tools are available.
