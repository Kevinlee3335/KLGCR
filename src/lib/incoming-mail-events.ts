export const incomingMailEvent = 'klgcr:incoming-mail';

export function isIncomingMailNotice(type?: string) {
  return type === 'incoming_email' || type === 'document_verification' || type === 'document_approval_requested';
}
