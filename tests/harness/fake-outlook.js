// A made-up Microsoft for the test server (OUTLOOK=1): sign-in with a code, and a mailbox holding one bank e-mail. Everything else that
// goes out keeps its own imitation.
const http = (code, data) => ({ http: code, bytes: [...Buffer.from(JSON.stringify(data))] });
function attach(rt, mode) {
  rt.svc.props.set("OUTLOOK_CLIENT_ID", "test-client");
  const before = rt.state.fetchHandler;
  let asked = 0;
  const mail = { id: "OUT1", subject: "Realizaste un consumo con tu tarjeta de débito BCP", from: { emailAddress: { name: "BCP", address: "notificaciones@notificacionesbcp.com.pe" } },
    toRecipients: [{ emailAddress: { address: "ana@outlook.com" } }], receivedDateTime: new Date().toISOString() };
  rt.state.fetchHandler = (url, options = {}) => {
    if (/login\.microsoftonline\.com/.test(url)) {
      if (mode === "noperm") throw new Error("You do not have permission to call UrlFetchApp.fetch");
      if (/devicecode$/.test(url)) { asked = 0; return http(200, { device_code: "dev", user_code: "ABCD1234", verification_uri: "https://www.microsoft.com/link", expires_in: 900, interval: 5 }); }
      if (options.payload.grant_type !== "refresh_token" && ++asked < 2) return http(400, { error: "authorization_pending" });
      if (mode === "expired") return http(400, { error: "expired_token" });
      if (mode === "declined") return http(400, { error: "authorization_declined" });
      return http(200, { access_token: "a", refresh_token: "r", expires_in: 3600 });
    }
    if (/graph\.microsoft\.com/.test(url)) {
      if (/\/me\?/.test(url)) return http(200, { mail: "ana@outlook.com" });
      if (/\/messages\//.test(url)) return http(200, Object.assign({}, mail, { body: { contentType: "text", content: "Total del consumo: S/ 18.50\nEmpresa: Tienda Outlook\nNúmero de Tarjeta de Débito: ****1234\nNúmero de operación: 770001" } }));
      return http(200, { value: decodeURIComponent(url).includes("notificacionesbcp") ? [mail] : [] });
    }
    return before ? before(url, options) : { ok: true, result: { message_id: 1 } };
  };
}
module.exports = { attach };
