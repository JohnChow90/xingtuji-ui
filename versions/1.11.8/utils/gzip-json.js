var pako = require('./pako.js');

module.exports = function decodeGzipJson(payload) {
  var bytes;
  if (typeof wx !== 'undefined' && wx.base64ToArrayBuffer) {
    bytes = new Uint8Array(wx.base64ToArrayBuffer(payload));
  } else if (typeof Buffer !== 'undefined' && Buffer.from) {
    bytes = new Uint8Array(Buffer.from(payload, 'base64'));
  } else {
    var binary = atob(payload);
    bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  return JSON.parse(pako.ungzip(bytes, { to: 'string' }));
};
