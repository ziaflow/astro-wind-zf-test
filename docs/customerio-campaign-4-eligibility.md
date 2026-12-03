# Customer.io campaign #4 eligibility draft

Approval artifact only. Campaign #4 is reported as running; this document does
not change its live configuration.

## Proposed entry filters

- `is_test` is not `true`.
- `communication_eligibility.inquiry_acknowledgment` is `true` for an
  inquiry acknowledgment.
- Marketing or promotional content additionally requires
  `communication_eligibility.marketing` to be `true` and a recorded subscription
  to the campaign's intended topic. The current contact form records no marketing
  consent, so it sets marketing eligibility to `false`.
- Do not enroll quarantined/rejected receipts, imported leads, previews, or events
  lacking these server-controlled properties.
- Apply a frequency cap before campaign entry; choose the cap with the campaign
  owner during approval.

The contact endpoint now sends the eligibility object in both the immediate
Customer.io webhook payload and the `form_submit` event properties. Campaign #4
currently has no additional filters or frequency cap per the supplied verified
finding. The live campaign must be updated and reviewed by its owner before this
containment can be considered complete.
