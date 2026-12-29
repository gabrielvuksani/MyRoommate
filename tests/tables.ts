import { createRequire } from "module";
import type { TestProject } from "vitest/node";
import * as schema from "../shared/schema";

declare module "vitest" {
  interface ProvidedContext {
    tables: string[];
  }
}

/** Works out the tables once for all test files, from the same schema the app uses. */
export default async function (project: TestProject) {
  const { generateDrizzleJson, generateMigration } = createRequire(import.meta.url)("drizzle-kit/api");
  project.provide("tables", await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema)));
}
