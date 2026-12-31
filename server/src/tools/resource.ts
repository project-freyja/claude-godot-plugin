import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** Resource files: read, create, change and inspect import settings. */
export function registerResourceTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_resource_read",
    {
      title: "Read a resource",
      description:
        "Loads a resource (.tres, .res, or an imported asset such as a texture) and lists its " +
        "properties as godot_node_get_properties does for a node: name, type, value, modified, " +
        "default, hints. Sub-resources appear as references with their class. Returns path, " +
        "class, script, name, uid and properties.",
      inputSchema: {
        path: z.string().describe("res:// path or project-relative path."),
        only_modified: z.boolean().optional().describe("Only properties that differ from the class default. Default false."),
      },
    },
    (params) => forward(bridge, "resource.read", params),
  );

  server.registerTool(
    "godot_resource_create",
    {
      title: "Create and save a resource",
      description:
        "Makes a resource of an engine class (StandardMaterial3D, TileSet, Gradient, Curve, " +
        "AudioStreamRandomizer ...), sets properties with the same coercion as the node tools, " +
        "and saves it as a .tres or .res file, as an editor undo step. A property that holds a " +
        "resource takes a reference {$type: Resource, path} or a new inline one {$type: " +
        "Resource, class, properties}. Refuses an existing path. Returns the saved resource " +
        "as godot_resource_read shows it, plus created.",
      inputSchema: {
        type: z.string().describe("Engine resource class."),
        path: z.string().describe("Where to save, ending in .tres or .res, inside the project."),
        properties: z.record(z.string(), z.unknown()).optional().describe("Property name to value. Default none."),
      },
    },
    (params) => forward(bridge, "resource.create", params),
  );

  server.registerTool(
    "godot_resource_set_property",
    {
      title: "Set properties on a saved resource",
      description:
        "Loads a .tres or .res file, sets one or more properties (all or nothing) and saves it " +
        "back, as an editor undo step. Anything using the resource sees the change at once. " +
        "Returns path, class, set, previous and saved.",
      inputSchema: {
        path: z.string().describe("res:// path or project-relative path of a .tres or .res file."),
        properties: z.record(z.string(), z.unknown()).describe("Property name to new value."),
      },
    },
    (params) => forward(bridge, "resource.set_property", params),
  );

  server.registerTool(
    "godot_resource_get_import_settings",
    {
      title: "Read an asset's import settings",
      description:
        "The importer, imported type, uid and import options of an imported asset (texture, " +
        "audio, model, font), read from its .import file. Returns path, importer, type, uid, " +
        "imported_files and params. NOT_FOUND for a file that is not imported.",
      inputSchema: { path: z.string().describe("res:// path or project-relative path of the asset.") },
    },
    (params) => forward(bridge, "resource.get_import_settings", params),
  );
}
