# Code signing policy

**Proposal only.** This project has no SignPath approval or signed release. The proposed acknowledgement, to activate only after approval, is “Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)”.

## Ownership and review

The [Windows test preview](https://github.com/dexterlr/vivienne/releases/tag/v2026.12.18-preview.1) uses a separate unsigned executable named VivienneSetup-Preview.exe and a separate ViviennePreview data folder. It does not use a publisher certificate. Check the release checksum, use fictional data only and leave Windows protections enabled. The preview is excluded from the proposed signing workflow. The controls below apply to future signed releases.

Before activation, replace each pending membership with a public role or permission-group link that identifies its members. Use approved project accounts. No personal email belongs here. Require MFA for the repository and signing service.

| Responsibility | Membership before activation |
| --- | --- |
| Authors maintaining source and build scripts | Pending |
| Reviewers checking contributions and release changes | Pending |
| Approvers authorising each individual signing request | Pending |

The protected main branch must require review of outside contributions and of changes to dependencies, build scripts, permissions, workflows and signing policy. Review the complete source commit before approving a build. Make the [privacy policy and uninstall guide](PRIVACY.md) and this Code signing policy accessible from the project home page and every download or release page.

## Before requesting access

Check the [Foundation terms](https://signpath.org/terms). Confirm the project is maintained, the licence and redistribution rights cover all included components, and the proposed executable format qualifies under the existing-release requirement. An earlier ZIP with a command script is a different format. Obtain confirmation before promising a Windows signature. A release must describe the software and system changes. Do not publish an unsigned, blocked test file as a working release.

## Controlled workflow

1. Configure the [GitHub trusted build integration](https://docs.signpath.io/trusted-build-systems/github) for this exact repository, workflow and protected main branch. Use hosted Windows runners and require source verification. Deny ad hoc file uploads. Confirm separate build and signing jobs in the same run are supported. Check the pinned actions at each upgrade.
2. Configure the release policy with manual approval, trusted timestamping and the exact [artifact rules](https://docs.signpath.io/artifact-configuration/syntax) below. Review the bundled native helper and confirm any nested signing requirements with the Foundation.
3. Protect the GitHub environment named signpath-release. Require approval and restrict it to main. Use a submitter-only environment secret named SIGNPATH_API_TOKEN. Never put its value into a file, a build argument or an issue.
4. Set repository variables REVIEWED_REPOSITORY (exact owner/repository) and FOUNDATION_CERT_SHA256 (64 uppercase hex digits from the independently confirmed public signing certificate). Configure SIGNPATH_ORGANIZATION_ID, SIGNPATH_PROJECT, SIGNPATH_POLICY and SIGNPATH_CONFIGURATION for that environment. A certificate rotation needs a new reviewed build. Keep SIGNPATH_READY unset until all gates are met. Its only enabling value is approved.
5. Manually start the workflow at the approved commit. The build uses the lockfile, compiles from source and uploads only VivienneSetup.exe in the standard GitHub artifact ZIP. The signing job passes that artifact ID to SignPath, then compares the returned program with the original, verifies the trust chain, timestamp, certificate fingerprint, product, version and launcher, and calculates a new SHA-256. The same executable becomes Start Vivienne.exe. The workflow has no publication step.
6. Review the signed result on clean Windows installations, including first use with an empty certificate cache, removal, cancellation, upgrade and rollback. Test with fictional data. The launcher requires cached Windows trust information, which may block a newly provisioned PC. The entry check covers the launcher and notice, not all installed files. Do not bypass verification if a test fails.

## Proposed SignPath artifact configuration

~~~xml
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <zip-file>
    <pe-file path="VivienneSetup.exe" product-name="Vivienne" product-version="2026.12.18.4" file-version="2026.12.18.4">
      <authenticode-sign hash-algorithm="sha256" />
    </pe-file>
  </zip-file>
</artifact-configuration>
~~~

Treat the above version as a review identifier. For a new version, update the executable metadata, verification checks, build ID, package version, lockfile, revision and signing configuration together. The shared Foundation publisher is not a project-specific identity. Check the project source and release checksum as well as Windows trust.
