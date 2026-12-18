import type { ElicitRequestFormParams, ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import {
  type ApprovalCard,
  type Approver,
  type ApproverOutcome,
  normalizeCode,
} from "./Approver.js";

export type Elicit = (params: ElicitRequestFormParams) => Promise<ElicitResult>;

/**
 * Asks the user directly through the MCP client's UI (MCP elicitation). The request goes from
 * server to client; the model is not a party to it and cannot fill it in.
 *
 * The user must type the approval code shown on the card. That turns "approve" into an
 * explicit act tied to this specific proposal, not a reflexive click on a generic dialog.
 */
export class ElicitationApprover implements Approver {
  readonly channel = "elicitation" as const;

  constructor(private readonly elicit: Elicit) {}

  howToApprove(code: string): string {
    return `If they want to go ahead, call execute_proposal: an approval box will ask them to type the code ${code}.`;
  }

  async request(card: ApprovalCard): Promise<ApproverOutcome> {
    let result: ElicitResult;
    try {
      result = await this.elicit({
        mode: "form",
        message: `${card.text}\n\nTo approve, type the approval code ${card.code}. To reject, decline.`,
        requestedSchema: {
          type: "object",
          properties: {
            approval_code: {
              type: "string",
              title: `Approval code (${card.code})`,
              description: "Type the code exactly as shown on the card above.",
              minLength: 9,
              maxLength: 9,
            },
          },
          required: ["approval_code"],
        },
      });
    } catch {
      return { kind: "declined", reason: "the approval dialog could not be shown" };
    }
    if (result.action !== "accept")
      return { kind: "declined", reason: `user chose ${result.action}` };
    if (normalizeCode(result.content?.approval_code) !== normalizeCode(card.code)) {
      return { kind: "declined", reason: "approval code did not match" };
    }
    return { kind: "approved" };
  }
}
