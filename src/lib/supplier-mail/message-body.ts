// Keep every byte of the stored text and only split the reading view at a
// recognizable quoted-message boundary. Ambiguous mail stays fully visible.
export function splitSupplierMessage(body: string) {
  const lines=body.match(/[^\n]*\n|[^\n]+$/g)??[];
  let offset=0;
  for(let i=0;i<lines.length;i++) {
    const line=lines[i].trim();
    const candidate=lines.slice(i,i+3).join('').trim();
    const gmail=/^On\s+[^\n]+(?:\n[^\n]*){0,2}?\s+wrote:\s*(?:\n|$)/i.test(candidate);
    const explicit=/^[-_ ]{2,}(?:Original Message|Forwarded message)[-_ ]{2,}$/i.test(line)
      || /^Begin forwarded message:$/i.test(line);
    const outlook=/^From:\s+.+/i.test(line)&&/^Sent:\s+/im.test(lines.slice(i+1,i+5).join(''))
      && /^Subject:\s+/im.test(lines.slice(i+1,i+6).join(''));
    const quoted=/^>\s?/.test(line)&&/^>\s?/.test((lines[i+1]??'').trim());
    if (offset>0 && body.slice(0,offset).trim() && (gmail||explicit||outlook||quoted))
      return {current:body.slice(0,offset),history:body.slice(offset)};
    offset+=lines[i].length;
  }
  return {current:body,history:''};
}

export function splitSupplierSender(sender: string) {
  const match=sender.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  if (!match) return { name:sender, address:'' };
  return {name:match[1].replace(/^"|"$/g,'').trim()||match[2],address:match[1].trim()?match[2]:''};
}
