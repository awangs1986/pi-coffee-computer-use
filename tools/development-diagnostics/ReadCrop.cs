// Windows-only verifier. Decode the bytes already returned by inspect, never
// query the desktop or other windows. Report counts and digests, no image data.
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Text;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
static class ReadCrop {
    static string Hash(string value){
        using(var sha=SHA256.Create())return BitConverter.ToString(
            sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
    }
    static void ReadAnimation(Dictionary<string,object> r,Bitmap bmp,string dir,string prefix) {
        int marker=0;bool valid=true;
        for(int i=0;i<8;i++){
            Color c=bmp.GetPixel(28+i*32,27);
            if(c.R>220&&c.G>220&&c.B>220)marker|=1<<i;
            else if(!(c.R>220&&c.G<35&&c.B<35))valid=false;
        }
        long begin=long.Parse(File.ReadAllText(prefix+".before")),end=long.Parse(File.ReadAllText(prefix+".after"));
        var frames=File.ReadAllLines(Path.Combine(dir,"frames.tsv")).Select(s=>s.Split('\t'))
          .Where(p=>p.Length==3).Select(p=>new {at=long.Parse(p[0]),frame=int.Parse(p[1]),tag=int.Parse(p[2])}).ToList();
        var last=frames.Last(p=>p.at<=begin);
        var range=frames.Where(p=>p.at>=last.at&&p.at<=end).ToList();
        r["readable"]=valid;r["frameStart"]=last.frame;r["frameEnd"]=range.Last().frame;
        r["captureBracketMs"]=Math.Round((end-begin)/10000.0);
        r["matchesDuring"]=valid&&range.Any(p=>p.tag==marker);
        r["distinctInBracket"]=range.Select(p=>p.tag).Distinct().Count();
        string printed=Path.Combine(dir,"printed.tsv");
        if(File.Exists(printed)){
            var events=File.ReadAllLines(printed).Select(s=>s.Split('\t'))
                .Where(p=>p.Length==3&&long.Parse(p[0])>=begin&&long.Parse(p[0])<=end).ToList();
            r["printEvents"]=events.Count;
            if(events.Count>0){
                r["printFrame"]=int.Parse(events[0][1]);
                r["exactAtPrint"]=valid&&events.All(p=>int.Parse(p[2])==marker);
            }
        }
        if(valid)r["marker"]=marker;
    }
    // This is deliberately specific to the test pattern. It only checks that
    // a random painted label survived. It never supplements the agent's OCR.
    static bool PaintedLabelMatches(Bitmap input,string expected){
        const string alphabet="0123456789ABCDEF";
        using(var f=new Font("Consolas",24,FontStyle.Bold)) {
            foreach(var hint in new[]{TextRenderingHint.SystemDefault,TextRenderingHint.AntiAliasGridFit,TextRenderingHint.ClearTypeGridFit}){
                var refs=new List<Bitmap>();
                try{
                    foreach(char c in alphabet){
                        var image=new Bitmap(190,55);refs.Add(image);
                        using(var g=Graphics.FromImage(image)){
                            g.TextRenderingHint=hint;g.Clear(Color.Navy);
                            g.DrawString("LOT"+new string(c,5),f,Brushes.White,4,4);
                        }
                    }
                    string answer="LOT";
                    for(int pos=0;pos<5;pos++){
                        int min=Int32.MaxValue,choice=0;
                        int left=9+(int)Math.Round((pos+3)*17.594);
                        for(int n=0;n<refs.Count;n++){
                            int delta=0;
                            for(int y=5;y<=46;y++)for(int x=left;x<left+17;x++)
                                delta+=Math.Abs(input.GetPixel(x,y).G-refs[n].GetPixel(x,y).G);
                            if(delta<min){min=delta;choice=n;}
                        }
                        answer+=alphabet[choice];
                    }
                    if(Hash(answer)==expected)return true;
                }finally{foreach(var image in refs)image.Dispose();}
            }
        }
        return false;
    }
    static int Main(string[] args){
        Guid id,token;
        if(args.Length!=3||!Guid.TryParseExact(args[0],"N",out id)||!Guid.TryParseExact(args[1],"N",out token)||
           !(args[2]=="east"||args[2]=="animated"))return 2;
        string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,id.ToString("N"));
        string prefix=Path.Combine(dir,token.ToString("N"));
        var r=new Dictionary<string,object>();
        using(var bmp=new Bitmap(prefix+".img")){
            r["width"]=bmp.Width;r["height"]=bmp.Height;
            bool valid=bmp.Width==284&&bmp.Height==118;
            r["exactSize"]=valid;
            int outside=0,black=0,ink=0;
            for(int y=0;y<bmp.Height;y++)for(int x=0;x<bmp.Width;x++){
                var c=bmp.GetPixel(x,y);
                if(c.R>190&&c.G<60&&c.B>190)outside++;
                if(c.R+c.G+c.B<60)black++;
                if(y<55&&c.R>185&&c.G>185&&c.B>185)ink++;
            }
            r["outsideMagenta"]=outside;r["black"]=black;r["whiteInk"]=ink;
            if(valid){
                var a=bmp.GetPixel(49,87);var b=bmp.GetPixel(201,87);var c=bmp.GetPixel(123,100);
                r["lime"]=a.R<30&&a.G>220&&a.B<30;
                r["orange"]=b.R>225&&b.G>130&&b.G<210&&b.B<40;
                r["navy"]=c.R<30&&c.G<30&&c.B>100&&c.B<155;
                if(args[2]=="animated")ReadAnimation(r,bmp,dir,prefix);
                else{
                    string expected=File.ReadAllLines(Path.Combine(dir,"visual.tsv")).Single(s=>s.StartsWith("east\t")).Split('\t')[1];
                    r["exactPaintedLabel"]=PaintedLabelMatches(bmp,expected);
                }
            }
        }
        Console.WriteLine(new JavaScriptSerializer().Serialize(r));
        return 0;
    }
}
