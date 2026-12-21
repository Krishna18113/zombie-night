# date-fns overnight shift

The original date-fns 4.1.0 matrix finished in 8m 45s at two workers (11 passed, 10 failed). Coroner persisted seven reproduced formatting assertions, all classified as **test portability**, not verified application defects: the German default `Intl` output differed from hard-coded English expectations. No assertions or application code were changed. Other failed cells are not proof of a defect. See the original run evidence under `runs/discovery/6960153e-c810-4df8-864c-d37c8fd0d96c`.

Calibration `8abb6d27-12a0-42c5-a76d-76fe13ddc901` ran six different Lord Howe, Kabul and Chatham settings in three two-worker waves, after a passing baseline. Total: 247.580 seconds, with a 105.896-second baseline; other cells took 44.558–47.301 seconds. Four passed and three German cells produced assertion failures. Persisted storage was 12,048,289 bytes, including the snapshot and database files. The initial full-matrix estimate was 7h 18m; the new wave estimate is about 6h 55m, before Coroner, which is workload dependent. The two estimates are not guarantees.

`date-fns-overnight.json` has 35 zones × 30 locales = 1,050 new probes and one baseline control. It excludes the original probe locales and thus also the calibration pairs. The matrix test verifies ICU locale resolution and canonical zone/locale uniqueness. Standard offsets, fractional offsets, DST, International Date Line regions, and several writing systems are included. The only repeated execution is the independent baseline control.

Start or resume from the repository root after preparing the image as in `phase6-shift.md` and running `npm run build`:

```powershell
npm run durable -- shift --config docs/date-fns-overnight.json --id 34df4ada-6957-4ae4-a132-ec26c1b776d2 --workers 2
```

Monitor committed progress with `npm run durable -- shift-status --run-dir runs/discovery/34df4ada-6957-4ae4-a132-ec26c1b776d2`. The live timestamped event ledger is in `state.sqlite`, and the export is `events.jsonl`. The reports are in `night-clerk/` under that directory. This command runs without Gemini, candidate Sonar credentials, or a Tirion repair worker; there is no authorized application repair for known test portability issues.
