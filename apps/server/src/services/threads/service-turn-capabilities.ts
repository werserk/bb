/**
 * The service-turn capability this server reports to plugins
 * (`experimental_serviceTurnCapabilities()`) and over HTTP
 * (`GET /capabilities/service-turns`). `finalReply` means the final reply of a
 * completed hidden `direction-result` turn is shown to the owner as a post and
 * raises attention once; a core without it omits the field.
 */
export const SERVICE_TURN_CAPABILITIES = {
  serviceTurns: { version: 1, finalReply: { version: 1 } },
} as const;
