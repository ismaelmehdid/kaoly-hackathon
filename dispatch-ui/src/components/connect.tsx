import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { CopyField } from "@/components/copy-field";
import { Tip } from "@/components/tip";
import chatgpt from "@/logos/openai.svg";
import claude from "@/logos/claude.svg";
import gemini from "@/logos/gemini.svg";
import mistral from "@/logos/mistral.svg";
import perplexity from "@/logos/perplexity.svg";

const NAME = "Brévane Dispatch";
const url = new URL("/mcp", location.href).href;
// opens Claude's own "Add custom connector" dialog, filled in
const claudeLink = `https://claude.ai/customize/connectors?${new URLSearchParams({ modal: "add-custom-connector", connectorName: NAME, connectorUrl: url })}`;
// No link fills the form in for these: the dialog gives the two values to paste. Steps are from each vendor's help pages, December 2026.
const VENDORS = [
  { name: "ChatGPT", logo: chatgpt, href: "https://chatgpt.com/plugins", steps: "Press +, then Add custom MCP server. Choose No authentication." },
  { name: "Gemini", logo: gemini, href: "https://gemini.google.com", steps: "Settings, Connected Apps, Add a custom app. Needs a personal account." },
  { name: "Mistral", logo: mistral, href: "https://console.mistral.ai", steps: "Connectors, Add connector, Custom MCP." },
  { name: "Perplexity", logo: perplexity, href: "https://www.perplexity.ai", steps: "Plugins, Add custom, Add MCP connector. Needs a paid plan." },
];

const Logo = ({ src }: { src: string }) => <img src={src} alt="" className="size-5" />;

function Vendor({ name, logo, href, steps }: (typeof VENDORS)[number]) {
  const title = `Add to ${name}`;
  return (
    <Dialog>
      <Tip text={title}>
        <DialogTrigger render={<Button variant="ghost" size="icon" aria-label={title} />}><Logo src={logo} /></DialogTrigger>
      </Tip>
      <DialogContent>
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Logo src={logo} />{title}</DialogTitle></DialogHeader>
        <FieldGroup>
          <Field><FieldLabel htmlFor="mcp-name">Name</FieldLabel><CopyField id="mcp-name" label="Name" value={NAME} /></Field>
          <Field><FieldLabel htmlFor="mcp-url">Server URL</FieldLabel><CopyField id="mcp-url" label="Server URL" value={url} /></Field>
        </FieldGroup>
        <DialogFooter>
          <Tip text={steps}>
            <Button nativeButton={false} render={<a href={href} target="_blank" rel="noopener" />}>Open {name}<ExternalLink data-icon="inline-end" /></Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Connect() {
  return (
    <div className="flex items-center pl-2">
      <span className="mr-auto text-sm font-medium">Connect</span>
      <Tip text="Add to Claude">
        <Button variant="ghost" size="icon" nativeButton={false} render={<a href={claudeLink} target="_blank" rel="noopener" aria-label="Add to Claude" />}>
          <Logo src={claude} />
        </Button>
      </Tip>
      {VENDORS.map((v) => <Vendor key={v.name} {...v} />)}
    </div>
  );
}
