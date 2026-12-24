/**
 * Doctor Coordinator
 * 
 * Main orchestrator for the doctor command.
 * Coordinates discovery, aggregation, execution, fix attempts, and output.
 */

import {
  DoctorOptions,
  DoctorResult,
  CheckResult,
  AggregatedRequirement,
} from './types';
import { DiscoveryService, ItemFilter, RequirementAggregator } from './services';
import { CheckExecutor } from './runners';
import { TerminalFormatter, JsonFormatter } from './formatters';
import { FixCoordinator } from './fix-coordinator';
import { ensureHostBaselineRequirements } from './host-baseline';
import { getCurrentPlatform } from './utils/platform';
import { Logger } from '../lib/logger';
import { collectGlobalDoctorReport, type GlobalDoctorReport } from '../lib/ai-sync/global-doctor';
import { tryFindThonnasProjectRoot } from '../lib/thonnas-project-root';

export interface DoctorCoordinatorOptions extends DoctorOptions {
  /** Output as JSON instead of terminal */
  json?: boolean;
}

export class DoctorCoordinator {
  private readonly discovery: DiscoveryService;
  private readonly executor: CheckExecutor;
  private readonly fixCoordinator: FixCoordinator;

  constructor(private readonly options: DoctorCoordinatorOptions) {
    this.discovery = new DiscoveryService(options.rootPath);
    this.executor = new CheckExecutor();
    this.fixCoordinator = new FixCoordinator();
  }

  /**
   * Run the doctor command
   */
  async run(): Promise<DoctorResult> {
    Logger.verbose('Starting doctor checks...');

    // Phase 1: Discover components and modules
    const allItems = await this.discovery.discoverAll();
    Logger.verbose(`Discovered ${allItems.length} components/modules`);

    // Phase 2: Filter items based on CLI options
    const filter = new ItemFilter({
      components: this.options.components,
      modules: this.options.modules,
    });
    const filteredItems = filter.filter(allItems);
    Logger.verbose(`Filtered to ${filteredItems.length} items`);

    // Phase 3: Aggregate requirements
    const aggregator = new RequirementAggregator({
      excludeKeywords: this.options.exclude,
      platform: getCurrentPlatform(),
    });
    const packageRequirements = aggregator.aggregate(filteredItems);
    // @intent Always check git even with zero discovered packages
    const requirements = ensureHostBaselineRequirements(packageRequirements);
    Logger.verbose(`Aggregated ${requirements.length} requirements (including host baseline)`);

    // Phase 4: Execute checks
    const results = await this.executor.executeAll(
      requirements,
      this.options.concurrent,
    );

    // Phase 4b: Machine-wide libs and outputs (read-only, advisory); a scoped run has no global section
    const globalReport = await collectGlobalDoctorReport({
      projectRoot: tryFindThonnasProjectRoot(this.options.rootPath),
      scoped: Boolean(this.options.components?.length || this.options.modules?.length),
      checkOutOfDate: this.options.globalCheck !== false,
    });

    // Phase 5: Build and format result
    const doctorResult = this.buildResult(results, globalReport);

    // Phase 6: Output initial results
    this.outputResult(doctorResult);

    // Phase 7: Attempt fixes if --fix flag is set
    if (this.options.fix && doctorResult.summary.failed > 0) {
      await this.fixCoordinator.attemptFixes(results, {
        interactive: this.options.interactive,
      });
    }

    return doctorResult;
  }

  /**
   * Build the final doctor result from check results
   */
  private buildResult(checks: CheckResult[], globalReport: GlobalDoctorReport | null = null): DoctorResult {
    const passed = checks.filter(c => c.status === 'pass').length;
    // @intent An unreadable global manifest is the only global failure; it counts as one failed check so JSON and exit code agree
    const failed = checks.filter(c => c.status === 'fail').length + (globalReport?.failed ? 1 : 0);
    const warnings = checks.filter(c => c.status === 'warning').length;
    const skipped = checks.filter(c => c.status === 'skip').length;

    return {
      timestamp: new Date().toISOString(),
      version: '1.0.0',
      summary: {
        passed,
        failed,
        warnings,
        skipped,
        status: failed > 0 ? 'fail' : 'pass',
      },
      excluded: this.options.exclude,
      checks,
      ...(globalReport ? { global: globalReport } : {}),
    };
  }

  /**
   * Output the doctor result using the appropriate formatter
   */
  private outputResult(result: DoctorResult): void {
    const formatter = this.options.json
      ? new JsonFormatter()
      : new TerminalFormatter({ verbose: this.options.verbose });

    formatter.format(result);
  }
}

