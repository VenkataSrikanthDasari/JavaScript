<%@ WebHandler Language="C#" Class="Pano360List" %>
// Optional listing service for the 360 Photo Viewer widget.
// Put this file in the root of the IIS site or application that serves the photos (needs the ASP.NET 4.x
// feature in IIS). It answers  list.ashx?folder=/sitephotos/12345/  with
//   {"folder":"/sitephotos/12345/","files":[{"name":"IMG_0001.jpg","size":482114,"modified":"2026-12-20T21:41:00Z"}]}
// Only image files directly inside the folder are listed, and only below Pano360.RootVirtualPath.
// Settings (web.config appSettings, all optional):
//   Pano360.RootVirtualPath  folder that may be listed, e.g. /sitephotos/ (default: this application's root)
//   Pano360.AllowedOrigins   comma-separated sites allowed to call this from the browser (CORS), e.g.
//                            https://gisapps.example.com . Leave empty when web.config or the IIS CORS module
//                            already adds Access-Control-Allow-Origin for the site (two headers break CORS).
// Written for .NET Framework 4.x. Not compiled or run while writing it: test it on your server first.
using System;
using System.Configuration;
using System.IO;
using System.Linq;
using System.Text;
using System.Web;

public class Pano360List : IHttpHandler
{
    private static readonly string[] Extensions = { ".jpg", ".jpeg", ".png", ".webp" };

    public bool IsReusable { get { return true; } }

    public void ProcessRequest(HttpContext context)
    {
        HttpRequest request = context.Request;
        HttpResponse response = context.Response;
        response.ContentType = "application/json";
        response.ContentEncoding = Encoding.UTF8;
        response.Cache.SetCacheability(HttpCacheability.NoCache);
        AddCors(context);
        if (request.HttpMethod == "OPTIONS") { response.StatusCode = 204; return; }
        if (request.HttpMethod != "GET") { Fail(response, 405, "method-not-allowed"); return; }

        string folder = (request.QueryString["folder"] ?? "").Trim();
        if (folder.Length == 0 || folder[0] != '/' || folder.Contains("..") || folder.Contains("\\") ||
            folder.Contains(":") || folder.Contains("*") || folder.Contains("?"))
        {
            Fail(response, 400, "bad-folder");
            return;
        }
        if (!folder.EndsWith("/")) { folder += "/"; }

        string rootSetting = ConfigurationManager.AppSettings["Pano360.RootVirtualPath"];
        string rootVirtual = VirtualPathUtility.ToAbsolute(string.IsNullOrEmpty(rootSetting) ? "~/" : rootSetting);
        if (!rootVirtual.EndsWith("/")) { rootVirtual += "/"; }
        if (!folder.StartsWith(rootVirtual, StringComparison.OrdinalIgnoreCase))
        {
            Fail(response, 403, "outside-root");
            return;
        }

        string physical, rootPhysical;
        try
        {
            physical = Path.GetFullPath(context.Server.MapPath(folder));
            rootPhysical = Path.GetFullPath(context.Server.MapPath(rootVirtual));
        }
        catch (Exception)
        {
            Fail(response, 400, "bad-folder");
            return;
        }
        if (!rootPhysical.EndsWith(Path.DirectorySeparatorChar.ToString())) { rootPhysical += Path.DirectorySeparatorChar; }
        if (!physical.EndsWith(Path.DirectorySeparatorChar.ToString())) { physical += Path.DirectorySeparatorChar; }
        if (!physical.StartsWith(rootPhysical, StringComparison.OrdinalIgnoreCase))
        {
            Fail(response, 403, "outside-root");
            return;
        }
        if (!Directory.Exists(physical)) { Fail(response, 404, "not-found"); return; }

        var files = new DirectoryInfo(physical).GetFiles()
            .Where(f => (f.Attributes & (FileAttributes.Hidden | FileAttributes.System)) == 0)
            .Where(f => Extensions.Contains(f.Extension.ToLowerInvariant()))
            .OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase);

        var sb = new StringBuilder();
        sb.Append("{\"folder\":").Append(Json(folder)).Append(",\"files\":[");
        bool first = true;
        foreach (FileInfo f in files)
        {
            if (!first) { sb.Append(','); }
            first = false;
            sb.Append("{\"name\":").Append(Json(f.Name))
              .Append(",\"size\":").Append(f.Length)
              .Append(",\"modified\":").Append(Json(f.LastWriteTimeUtc.ToString("yyyy-MM-ddTHH:mm:ssZ")))
              .Append('}');
        }
        sb.Append("]}");
        response.Write(sb.ToString());
    }

    private static void AddCors(HttpContext context)
    {
        string allowed = ConfigurationManager.AppSettings["Pano360.AllowedOrigins"];
        string origin = context.Request.Headers["Origin"];
        if (string.IsNullOrEmpty(allowed) || string.IsNullOrEmpty(origin)) { return; }
        bool ok = allowed.Split(',').Select(s => s.Trim().TrimEnd('/'))
            .Any(s => string.Equals(s, origin, StringComparison.OrdinalIgnoreCase));
        if (!ok) { return; }
        context.Response.AppendHeader("Access-Control-Allow-Origin", origin);
        context.Response.AppendHeader("Access-Control-Allow-Credentials", "true");
        context.Response.AppendHeader("Vary", "Origin");
    }

    private static void Fail(HttpResponse response, int status, string code)
    {
        response.StatusCode = status;
        response.TrySkipIisCustomErrors = true;
        response.Write("{\"error\":" + Json(code) + "}");
    }

    private static string Json(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < ' ' || c == '<' || c == '>' || c == '&') { sb.AppendFormat("\\u{0:x4}", (int)c); }
                    else { sb.Append(c); }
                    break;
            }
        }
        return sb.Append('"').ToString();
    }
}
