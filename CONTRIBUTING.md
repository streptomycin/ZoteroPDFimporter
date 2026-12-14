# Contributing to Zotero PDF Importer

Thank you for your interest in improving **Zotero PDF Importer**! Contributions from researchers, librarians, and developers are welcome.

## Ways to Contribute

- **Bug Reports:** Open an issue describing your Zotero version, OS, steps to reproduce, and relevant excerpts from `Help → Debug Output Logging`. If reporting a DOI extraction issue, please include anonymized header text or the publisher layout pattern (do not upload copyrighted PDFs).
- **DOI Extraction Improvements:** Real-world publisher PDFs are diverse! Pull requests that improve `src/core/doi.ts`, `src/core/pdf-metadata.ts`, or `src/core/doi-extractor.ts` **must** include regression unit tests in `tests/`.
- **Localization:** Additional Fluent (`.ftl`) locale files under `addon/locale/<lang>/` are welcome.
- **Documentation:** Clarifications, workflow tips, and troubleshooting entries in `docs/`.

## Pull Request Checklist

1. Fork the repository and create a descriptive feature or fix branch from `main`.
2. Keep pure domain logic in `src/core/` separated from Zotero runtime code in `src/zotero/`.
3. Preserve the **read-only source folder** guarantee—never add code that silently modifies or deletes user PDFs in the scanned directory.
4. Add or update unit tests in `tests/` for every behavioral change.
5. Run the full verification suite and confirm it passes cleanly:
   ```bash
   npm run verify
   ```
6. Write clear, atomic commit messages following Conventional Commits (e.g., `feat:`, `fix:`, `docs:`, `test:`).

## License

By contributing to this repository, you agree that your contributions will be licensed under the [MIT License](LICENSE).
