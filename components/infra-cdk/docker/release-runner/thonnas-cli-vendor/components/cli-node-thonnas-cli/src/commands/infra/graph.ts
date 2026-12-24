import { InfraCommandBase } from './base';
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { buildInfraGraph, writeInfraGraph } from '../../lib/infra-graph';

export interface InfraGraphOptions extends GlobalOptions {
  /** Environment whose thonnas-infra.json blocks to read (default/env merge). Defaults to "development". */
  env?: string;
  /** Write the graph here instead of the default project/generated/infra-graph.json */
  output?: string;
  /** Print the graph to stdout instead of (or in addition to, with --output) writing a file */
  stdout?: boolean;
}

// @intent FEAT-011 phase 4: build the strategy-dependency graph once so any infra
// provider (any language) reads one generated file instead of re-implementing discovery.
export class InfraGraphCommand extends InfraCommandBase {
  private readonly commandOptions: InfraGraphOptions;
  private readonly transactionId = `infra-graph-${Date.now()}`;

  constructor(options: InfraGraphOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:graph';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    const projectRoot = this.commandOptions.projectRoot ?? this.findRepoRoot(process.cwd());
    const graph = await buildInfraGraph(projectRoot, this.commandOptions.env ?? 'development');

    let writtenPath: string | undefined;
    if (!this.commandOptions.stdout || this.commandOptions.output) {
      writtenPath = await writeInfraGraph(projectRoot, graph, this.commandOptions.output);
    }

    if (this.commandOptions.stdout) {
      console.log(JSON.stringify(graph, null, 2));
    }

    if (OutputFormatter.isJsonMode()) {
      OutputFormatter.success('Infra graph built', {
        path: writtenPath,
        env: graph.env,
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        unresolved: graph.unresolved.length,
        portConflicts: graph.portConflicts.length,
      });
      return;
    }

    if (writtenPath) {
      Logger.success(`Infra graph written to ${writtenPath} (${graph.nodes.length} nodes, ${graph.edges.length} edges).`);
      Logger.info(
        'Note: this only writes the graph. Generated compose files (infra-docker generated/compose-fragments/*.yml) are NOT regenerated -- run `thonnas build` (or `npm run e2e-build` in components/infra-docker) after editing a component compose file.',
      );
    }
    if (graph.unresolved.length > 0) {
      for (const item of graph.unresolved) {
        const label =
          item.reason === 'gap'
            ? `no installed component implements strategy "${item.need.strategy}"`
            : item.reason === 'ambiguous-not-resolved'
              ? `ambiguous strategy "${item.need.strategy}" has no recorded resolution -- run thonnas component/module install`
              : `resolved strategy "${item.need.strategy}" points at a component no longer installed -- re-run thonnas install`;
        Logger.warn(`  ${item.need.consumer} (purpose: ${item.need.purpose}): ${label}`);
      }
    }
    if (graph.portConflicts.length > 0) {
      for (const conflict of graph.portConflicts) {
        Logger.warn(
          `  ${conflict.instanceKey} (endpoint: ${conflict.endpointName}): default host port ${conflict.defaultHostPort} ` +
            `was taken and no free port was found in range ${conflict.hostPortRange[0]}-${conflict.hostPortRange[1]} -- widen the range or free a port.`,
        );
      }
    }
  }
}

