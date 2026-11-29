import { formatDoctorReport, runDoctor } from '../core/doctor';

export async function doctor(opts: { root?: string; json?: boolean }): Promise<void> {
  const report = await runDoctor({ root: opts.root });
  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(formatDoctorReport(report) + '\n');
  }
  process.exitCode = report.ok ? 0 : 1;
}
