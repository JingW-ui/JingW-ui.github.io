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
def show(tag, obj, n=6000):
    print("=== " + tag + " ===")
    print(json.dumps(obj, ensure_ascii=False)[:n])

# 1d with date_geq / date_lt (Date scalars)
q3 = 'query($z:String!,$s:Date!,$e:Date!){viewer{zones(filter:{zoneTag:$z}){httpRequests1dGroups(filter:{date_geq:$s,date_lt:$e},limit:60,orderBy:[date_ASC]){dimensions{date} sum{requests pageViews visits uniqueVisitors}}}}}'
show("ONEDAY_A", gql(q3, {"z": zone, "s": d_start, "e": d_end}), 6000)
# 1d without uniqueVisitors
q3b = 'query($z:String!,$s:Date!,$e:Date!){viewer{zones(filter:{zoneTag:$z}){httpRequests1dGroups(filter:{date_geq:$s,date_lt:$e},limit:60,orderBy:[date_ASC]){dimensions{date} sum{requests pageViews visits}}}}}'
show("ONEDAY_B", gql(q3b, {"z": zone, "s": d_start, "e": d_end}), 6000)
# 1d try datetime_gt / datetime_lt
q3c = 'query($z:String!,$s:String!,$e:String!){viewer{zones(filter:{zoneTag:$z}){httpRequests1dGroups(filter:{datetime_geq:$s,datetime_lt:$e},limit:60,orderBy:[date_ASC]){dimensions{date} sum{requests pageViews visits}}}}}'
show("ONEDAY_C", gql(q3c, {"z": zone, "s": s2, "e": e}), 500)
# 1h groups 48h
q4 = 'query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequests1hGroups(filter:{datetime_geq:$s,datetime_lt:$e},limit:100,orderBy:[datetime_ASC]){dimensions{datetime} sum{requests pageViews visits}}}}}'
show("ONEHOUR", gql(q4, {"z": zone, "s": s2, "e": e}), 5000)
