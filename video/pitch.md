# Demo pitch (2 minutes, about 245 spoken words)

Three numbers on screen, nothing else: **1 in 4**, **76%**, **94%**.

| Time | Say | On screen |
|---|---|---|
| 0:00–0:20 | At Brévane, one breakdown visit in four ends with "part to be ordered". Five thousand eight hundred visits out of twenty-four thousand in Paris. The technician drives out, finds the fault, and has to come back. Nobody knew which part to load, and who to send is decided by eye. | You on camera. Card: **1 in 4** · "5,883 of 24,003 Paris breakdown visits end with *part to be ordered*" |
| 0:20–1:10 | This is our dispatch server. It is live, with no login. I press Next request. A real breakdown from Brévane's December schedule comes in. From the customer's own words and the machine, it picks the three most likely parts and says where each one is: in the van, in the warehouse, or to order. It picks the technician and shows the reason for the score. It books the slot. I click the van: the part is reserved. Visit done: the quote is drafted from the 2026 rate card and the contract. A human approves, the customer signs. | Screen recording of the live URL, address bar visible. Next request → job card → van stock → Visit done → Approve quote → Customer signs |
| 1:10–1:30 | How good is the parts guess? On 2,119 Paris jobs the model never saw, the exact part is in the top three 76 percent of the time. The right kind of part, 94 percent. | Card: **76%** exact part in the top three · **94%** right kind of part · "2,119 Paris jobs never used in training" |
| 1:30–1:45 | You can use it today. It is an MCP server. Paste one text into the agent your company already has, and it dispatches from one sentence. No new tool to learn. | `/install` page, then the sentence typed in Claude and the job appearing on the live page |
| 1:45–2:00 | And we fake nothing. Customers, vans, stock and prices are Brévane's own data. One piece is simulated, the supplier order, and it says so on screen. We claim no euros saved. We show what we measured. | You on camera. Card: "Measured, not assumed" |

## Where each number comes from

- **1 in 4**: 5,883 of 24,003 completed Paris breakdown visits have the result "part to be ordered" (`Ideas/one-visit-all-done.md`, rebuilt by `pipeline/parts.py`).
- **76%** and **94%**: 75.8% exact catalogue reference in the top three, 94.3% right part family in the top three, on 2,119 Paris jobs called on or after 2026-06-01 and never used in training. The live app returns both at `GET /api/state`.
