/**
 * Doctor Output Formatters
 */

import { DoctorResult } from '../types';

/**
 * Interface for doctor output formatters
 */
export interface DoctorFormatter {
  format(result: DoctorResult): void;
}

export { TerminalFormatter } from './terminal';
export { JsonFormatter } from './json';

