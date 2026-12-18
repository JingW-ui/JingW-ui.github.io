import os, json, urllib.request, urllib.error, datetime

def gql(q, v=None):
    req = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
        data=json.dumps({"query": q, "variables": v or {}}).encode(),
        headers={"Authorization": "Bearer " + os.environ["CF_API_TOKEN"], "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return {"http_error": e.code, "body": e.read().decode()[:800]}
    except Exception as e:
        return {"error": str(e)}

zone = os.environ["CF_ZONE_ID"]
now = datetime.datetime.now(datetime.timezone.utc)
fmt = "%Y-%m-%dT%H:%M:%SZ"
s2 = (now - datetime.timedelta(days=2)).strftime(fmt)
e = now.strftime(fmt)
d_start = (now - datetime.timedelta(days=30)).strftime("%Y-%m-%d")
d_end = (now + datetime.timedelta(days=1)).strftime("%Y-%m-%d")

def slim_1d(body):
    try:
        rows = body["data"]["viewer"]["zones"][0]["httpRequests1dGroups"]
        return {r["dimensions"]["date"]: {"requests": r["sum"]["requests"], "pageViews": r["sum"]["pageViews"], "uniques": (r.get("uniq") or {}).get("uniques")} for r in rows}
    except Exception:
        return body

q3 = 'query($z:String!,$s:Date!,$e:Date!){viewer{zones(filter:{zoneTag:$z}){httpRequests1dGroups(filter:{date_geq:$s,date_lt:$e},limit:60,orderBy:[date_ASC]){dimensions{date} sum{requests pageViews} uniq{uniques}}}}}'
r3 = gql(q3, {"z": zone, "s": d_start, "e": d_end})
print("=== ONEDAY ===")
print(json.dumps(slim_1d(r3), ensure_ascii=False))

q4 = 'query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequests1hGroups(filter:{datetime_geq:$s,datetime_lt:$e},limit:100,orderBy:[datetime_ASC]){dimensions{datetime} sum{requests pageViews} uniq{uniques}}}}}'
r4 = gql(q4, {"z": zone, "s": s2, "e": e})
print("=== ONEHOUR_ERR_OR_HEAD ===")
try:
    rows = r4["data"]["viewer"]["zones"][0]["httpRequests1hGroups"]
    print("rows", len(rows))
    for r in rows[-6:]:
        print(r["dimensions"]["datetime"], r["sum"])
except Exception:
    print(json.dumps(r4, ensure_ascii=False)[:600])
