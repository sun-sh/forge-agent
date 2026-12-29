## Summary

Describe the user-visible or operational change and its scope.

## Evidence

- [ ] npm run check
- [ ] npm run test:direct when task execution or delivery behavior changed
- [ ] npm run test:web when Web behavior changed
- [ ] npm run pack:check when packaging, installation, or documentation changed
- [ ] Focused security, trust, persistence, recovery, and failure-boundary tests for affected behavior

List commands actually run and their results. Do not report planned checks as passing.

## Documentation and boundaries

- [ ] Updated the relevant usage, architecture, operations, or evaluation documentation
- [ ] Updated both READMEs for user-visible capabilities or setup
- [ ] Added a substantive entry under Unreleased in CHANGELOG.md
- [ ] Preserved the Pi and Forge ownership boundary
- [ ] Checked that the diff contains no credentials, local paths, private sessions, or unsupported quality claims

Describe any remaining limitation, migration concern, or unverified acceptance.
