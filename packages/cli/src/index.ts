#!/usr/bin/env node
/**
 * Mosaic CLI — 资产中枢的本地分发工具。
 *
 * 命令面：
 *   login / sync / status / adopt                     （Phase 0-2）
 *   memory / rule / skill / knowledge                 （Task #13：全资产管理）
 */
import { Command } from 'commander';
import { loginCommand } from './commands/login.js';
import { syncCommand } from './commands/sync.js';
import { statusCommand } from './commands/status.js';
import { adoptCommand } from './commands/adopt.js';
import { memoryCommand } from './commands/memory.js';
import { ruleCommand } from './commands/rule.js';
import { skillCommand } from './commands/skill.js';
import { knowledgeCommand } from './commands/knowledge.js';

const program = new Command()
  .name('mosaic')
  .description('Mosaic Agent 资产中枢 CLI')
  .version('0.1.0');

program.addCommand(loginCommand);
program.addCommand(syncCommand);
program.addCommand(statusCommand);
program.addCommand(adoptCommand);
program.addCommand(memoryCommand);
program.addCommand(ruleCommand);
program.addCommand(skillCommand);
program.addCommand(knowledgeCommand);

program.parse();
