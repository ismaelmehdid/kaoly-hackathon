import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { CopyField, useCopy } from "@/components/copy-field";
import { Tip } from "@/components/tip";
import { message } from "@/api";
import claudeLogo from "@/logos/claude.svg";
import claudeCodeLogo from "@/logos/claude-code.svg";
import openaiLogo from "@/logos/openai.svg";

const NAME = "Brévane Dispatch";
const url = new URL("/mcp", location.href).href;
// opens Claude's own "Add custom connector" dialog, filled in
const claude = `https://claude.ai/customize/connectors?${new URLSearchParams({ modal: "add-custom-connector", connectorName: NAME, connectorUrl: url })}`;

const Logo = ({ src }: { src: string }) => <img src={src} alt="" className="size-5" />;

function ChatGpt() {
  return (
    <Dialog>
      <Tip text="Add to ChatGPT">
        <DialogTrigger render={<Button variant="ghost" size="icon" aria-label="Add to ChatGPT" />}><Logo src={openaiLogo} /></DialogTrigger>
      </Tip>
      <DialogContent>
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Logo src={openaiLogo} />Add to ChatGPT</DialogTitle></DialogHeader>
        <FieldGroup>
          <Field><FieldLabel htmlFor="gpt-name">Name</FieldLabel><CopyField id="gpt-name" label="Name" value={NAME} /></Field>
          <Field><FieldLabel htmlFor="gpt-url">Server URL</FieldLabel><CopyField id="gpt-url" label="Server URL" value={url} /></Field>
        </FieldGroup>
        <DialogFooter>
          <Tip text="Press +, then Add custom MCP server. Choose No authentication.">
            <Button nativeButton={false} render={<a href="https://chatgpt.com/plugins" target="_blank" rel="noopener" />}>
              Open ChatGPT<ExternalLink data-icon="inline-end" />
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ClaudeCode() {
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState(""); // loaded before the click: Safari allows a copy only straight after one
  const { copied, copy } = useCopy();
  useEffect(() => {
    if (!open || setup) return;
    fetch("/install")
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`install: HTTP ${res.status}`))))
      .then(setSetup, (e) => toast.error(message(e)));
  }, [open, setup]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tip text="Add to Claude Code">
        <DialogTrigger render={<Button variant="ghost" size="icon" aria-label="Add to Claude Code" />}><Logo src={claudeCodeLogo} /></DialogTrigger>
      </Tip>
      <DialogContent>
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Logo src={claudeCodeLogo} />Add to Claude Code</DialogTitle></DialogHeader>
        <Field>
          <FieldLabel htmlFor="command">Command</FieldLabel>
          <CopyField wrap id="command" label="Command" value={`claude mcp add --transport http brevane-dispatch ${url}`} />
        </Field>
        <DialogFooter>
          <Tip text="Server, skill and a check for new requests every 5 minutes">
            <Button disabled={!setup} onClick={(e) => copy(e, setup)}>{copied ? "Copied" : "Copy full setup"}</Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Connect() {
  return (
    <div className="flex items-center gap-1 pl-2">
      <span className="mr-auto text-sm font-medium">Connect</span>
      <Tip text="Add to Claude">
        <Button variant="ghost" size="icon" nativeButton={false} render={<a href={claude} target="_blank" rel="noopener" aria-label="Add to Claude" />}>
          <Logo src={claudeLogo} />
        </Button>
      </Tip>
      <ChatGpt />
      <ClaudeCode />
    </div>
  );
}
