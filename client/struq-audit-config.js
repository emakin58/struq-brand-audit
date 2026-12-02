/* =====================================================================
   Struq Brand Audit: where the server half lives
   Set this to your deployed endpoint, e.g.
     window.STRUQ_AUDIT_WORKER = 'https://your-project.vercel.app/api';
   When the page is served from the same Vercel project as the engine,
   it calls /api on its own address instead (ad blockers leave
   same-site requests alone).
   ===================================================================== */
window.STRUQ_AUDIT_WORKER = '';
(function () {
  var h = location.hostname;
  if (/^https?:$/.test(location.protocol) && (/\.vercel\.app$/.test(h) || window.STRUQ_SAME_ORIGIN_API)) {
    window.STRUQ_AUDIT_WORKER = location.origin + '/api';
  }
})();
