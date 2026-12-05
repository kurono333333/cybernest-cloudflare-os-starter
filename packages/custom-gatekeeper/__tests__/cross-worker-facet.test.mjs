// Run after `pnpm exec capnweb-validate build --out .wrangler/validate`.
// Unlike same-worker Vitest fixtures, this crosses the deployed facet-class boundary.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(root + "package.json");
const wranglerRequire = createRequire(require.resolve("wrangler/package.json"));
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const { build } = wranglerRequire("esbuild");
const { parse } = wranglerRequire("jsonc-parser");
const config = parse(await readFile(root + "wrangler.jsonc", "utf8"));
const managerA = "44444444-4444-4444-8444-444444444444";
const managerB = "54444444-4444-4444-8444-444444444444";
const custom = await build({
  stdin: {
    contents: `
    export * from './.wrangler/validate/src/index.ts';
    import { WorkerEntrypoint as FixtureEntrypoint } from 'cloudflare:workers';
    export class LegacyFactory extends FixtureEntrypoint {
      create(access) { return this.ctx.exports.CustomAccount({props:{access}}); }
    }
  `,
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  conditions: ["workerd", "worker", "browser"],
  external: ["cloudflare:*", "node:*"],
});

const coreFixture = (label) => `
import { WorkerEntrypoint } from "cloudflare:workers";
export class Access extends WorkerEntrypoint {
  assertBoundTo(id){if(id!==this.ctx.props.managerId)throw Error("wrong manager");return "cybernest-knowledge-read-v1";}
}
export class Writer extends WorkerEntrypoint {
  assertBoundTo(id){if(id!==this.ctx.props.managerId)throw Error("wrong writer");return "cybernest-knowledge-bronze-write-v2";}
  recallWorkWiki(){
    const note=this.ctx.props.managerId;
    return {ok:true,value:{match:{section:"editing",text:"Wiki ${label} "+note,generation:1,
      source:{note,version:"v1",experience:"edit",url:"/knowledge/notes/"+note+"/versions/v1"}},recent:[]}};
  }
}
export class Source extends WorkerEntrypoint {
  assertBoundTo(id){if(id!==this.ctx.props.managerId)throw Error("wrong source");return "cybernest-knowledge-source-read-v1";}
}
export default {async fetch(request,env,ctx){
  const url=new URL(request.url), managerId=url.searchParams.get("manager"), props={managerId};
  try{return Response.json(await env.CONSUMER.getByName(managerId).run(managerId,ctx.exports.Access({props}),ctx.exports.Writer({props}),ctx.exports.Source({props}),url.pathname));}
  catch(error){return Response.json({error:error.message},{status:500});}
}};
`;
const consumer = `
import { DurableObject, RpcStub, RpcTarget } from "cloudflare:workers";
class Queue extends RpcTarget {
  observations=[];uses=[];
  getWorkNoteChat(){return 1;}
  authorizeObservation(observation){this.observations.push(observation);}
  rememberWorkWiki(use){this.uses.push(use);}
}
export class Consumer extends DurableObject {
  async run(id,access,writer,source,mode) {
    if(mode==="/legacy") {
      const legacy=await this.env.LEGACY.create(access);
      let denied=false;try{await legacy.inspectManagerBinding("${managerB}");}catch(error){denied=error.message==="wrong manager";}
      await this.ctx.storage.put("account",legacy);
      return {binding:await legacy.inspectManagerBinding(id),denied};
    }
    let account=await this.ctx.storage.get("account");
    let installed=false;
    if(!account || await account.inspectManagerBinding(id)==="legacy"){
      account=await this.env.VENDOR.createManagerAccount(id,access);
      await account.installBronzeRoles(id,writer,source);
      await this.ctx.storage.put("account",account);
      installed=true;
    }
    if(mode==="/foreign"){
      let denied=false;
      try{await this.env.VENDOR.createManagerAccount("${managerB}",access);}catch(error){denied=error.message==="wrong manager";}
      return {denied,binding:await account.inspectManagerBinding(id)};
    }
    if(mode==="/restart")this.ctx.facets.abort("knowledge",new Error("fixture restart"));
    const cls=await account.getSingletonGatekeeperClass();
    const facet=this.ctx.facets.get("knowledge",()=>({class:cls,id:"knowledge"}));
    if(mode==="/types")return {vendor:await this.env.VENDOR.getTypeScriptTypes(),resource:await facet.getTypeScriptTypes()};
    const queue=new Queue();
    using stub=new RpcStub(queue);
    using session=await facet.startSession(stub);
    const result=await session.recallWorkWiki({scenes:["editing"],topics:["notes"]});
    return {installed,result,observations:queue.observations,uses:queue.uses};
  }
}
export default {fetch(){return new Response("fixture");}};
`;

test("persisted Wiki roles stay Manager-scoped across Worker update, facet restart and account upgrade", async () => {
  const common = {
    modules: true,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    outboundService: () => new Response("Network forbidden in fixture", { status: 503 }),
  };
  const options = (coreScript, workNotesEnabled = "true") =>
    convertV4MiniflareOptions({
      workers: [
        {
          ...common,
          name: "core",
          script: coreScript,
          durableObjects: {
            CONSUMER: { className: "Consumer", scriptName: "consumer", useSQLite: true },
          },
        },
        {
          ...common,
          bindings: { CYBERNEST_01_WORK_NOTES_ENABLED: workNotesEnabled },
          name: "custom",
          script: custom.outputFiles[0].text,
          durableObjects: Object.fromEntries(
            config.migrations
              .flatMap((m) => m.new_sqlite_classes ?? [])
              .map((className) => [className, { className, useSQLite: true }]),
          ),
        },
        {
          ...common,
          name: "consumer",
          script: consumer,
          durableObjects: { CONSUMER: { className: "Consumer", useSQLite: true } },
          serviceBindings: {
            VENDOR: { name: "custom", entrypoint: "GatekeeperVendor" },
            LEGACY: { name: "custom", entrypoint: "LegacyFactory" },
          },
        },
      ],
    });
  const mf = new Miniflare(options(coreFixture("initial")));
  const call = async (path, managerId = managerA) => {
    const response = await mf.dispatchFetch("http://fixture" + path + "?manager=" + managerId);
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  try {
    const check = (out, id, label, installed) => {
      assert.equal(out.installed, installed);
      assert.equal(out.result.value.match.text, "Wiki " + label + " " + id);
      assert.equal(out.result.value.match.source.note, id);
      assert.deepEqual(
        out.observations.map((o) => [o.containsRestrictedData, o.ownerInvitesOnly, o.subresources]),
        [[true, true, ["private-work-notes"]]],
      );
      assert.deepEqual(
        out.uses.map((use) => use.material.source.note),
        [id],
      );
    };
    check(await call("/wiki"), managerA, "initial", true);
    const declared = await readFile(new URL("../src/types.d.ts", import.meta.url), "utf8");
    assert.deepEqual(await call("/types"), { vendor: declared, resource: declared });
    check(await call("/restart"), managerA, "initial", false);
    assert.deepEqual(await call("/foreign"), { denied: true, binding: "bound" });
    check(await call("/wiki", managerB), managerB, "initial", true);
    await mf.setOptions(options(coreFixture("updated")));
    check(await call("/wiki"), managerA, "updated", false);
    check(await call("/wiki", managerB), managerB, "updated", false);
    assert.deepEqual(await call("/legacy"), { binding: "legacy", denied: true });
    check(await call("/wiki"), managerA, "updated", true);
    check(await call("/restart"), managerA, "updated", false);
    await mf.setOptions(options(coreFixture("updated"), "false"));
    const disabled = "interface KnowledgeBase {}";
    assert.deepEqual(await call("/types"), { vendor: disabled, resource: disabled });
  } finally {
    await mf.dispose();
  }
});
