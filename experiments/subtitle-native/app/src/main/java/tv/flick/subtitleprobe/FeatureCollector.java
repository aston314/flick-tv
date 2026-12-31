package tv.flick.subtitleprobe;

import androidx.media3.common.C;
import android.os.Debug;
import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** Test-only bounded speech-band feature extractor, independent implementation. */
final class FeatureCollector {
    private static final int N=1024, CAP=1200;
    private final double[] signal=new double[N], re=new double[N], im=new double[N], window=new double[N], prevDb=new double[N/2];
    private final int[] reverse=new int[N];
    private final double[] c=new double[N/2], s=new double[N/2], t=new double[CAP], en=new double[CAP], fl=new double[CAP];
    private int write, used, seen, rows, generation, sampleRate, channels, encoding;
    private long hashBytes;
    private long lastBucket=Long.MIN_VALUE, lastUs=Long.MIN_VALUE, analysisNs, bytes;
    long crc=0xcbf29ce484222325L;
    int resets, backwards, gaps, unsupported, chunks;
    FeatureCollector(){
        for(int k=0;k<N;k++){window[k]=0.42-.5*Math.cos(2*Math.PI*k/(N-1))+.08*Math.cos(4*Math.PI*k/(N-1));reverse[k]=Integer.reverse(k)>>>22;}
        for(int k=0;k<N/2;k++){c[k]=Math.cos(-2*Math.PI*k/N);s[k]=Math.sin(-2*Math.PI*k/N);}
        clear();
    }
    synchronized void configure(int rate,int count,int pcm){if(rate!=sampleRate||channels!=count||pcm!=encoding){sampleRate=rate;channels=count;encoding=pcm;clear();}}
    synchronized void clear(){
        write=used=seen=rows=0; generation++; resets++; lastBucket=lastUs=Long.MIN_VALUE;
        java.util.Arrays.fill(prevDb,-200.0); backwards=gaps=0;
    }
    synchronized void accept(ByteBuffer src,int start,int end,int originalStart,long pts,boolean analyze){
        if(end<=start)return; chunks++; bytes+=end-start;
        ByteBuffer b=src.duplicate().order(ByteOrder.LITTLE_ENDIAN);
        // Same byte fingerprint work in both baseline and probe, using absolute reads.
        // Only consumed bytes are counted, including partial AudioSink retries.
        int hashSampleBytes=encoding==C.ENCODING_PCM_FLOAT?4:2;
        long cap=90L*sampleRate*channels*hashSampleBytes;
        for(int j=start;j<end&&hashBytes<cap;j++) {crc^=(b.get(j)&255);crc*=1099511628211L;hashBytes++;}
        if(!analyze)return;
        final int raw=encoding==C.ENCODING_PCM_16BIT?2:encoding==C.ENCODING_PCM_FLOAT?4:0;
        if(raw==0||sampleRate<8000||channels<1||channels>16){unsupported++;return;}
        final int stride=raw*channels;
        if((start-originalStart)%stride!=0||(end-start)%stride!=0){unsupported++;return;}
        long before=Debug.threadCpuTimeNanos();
        for(int p=start;p+stride<=end;p+=stride){
            long u=pts+(long)(p-originalStart)/stride*1000000L/sampleRate;
            if(lastUs!=Long.MIN_VALUE){if(u+1000<lastUs){backwards++; continue;}if(u-lastUs>110000)gaps++;}
            lastUs=u;
            double mono=0;
            for(int ch=0;ch<channels;ch++) mono+=(raw==2?b.getShort(p+raw*ch)/32768.0:b.getFloat(p+raw*ch));
            if(!Double.isNaN(mono)&&!Double.isInfinite(mono))signal[write]=mono/channels;else signal[write]=0;
            write=(write+1)&(N-1); if(used<N)used++;
            long bucket=u/100000L;
            if(used==N&&bucket!=lastBucket){lastBucket=bucket;measure(u);}
        }
        analysisNs+=Debug.threadCpuTimeNanos()-before;
    }
    private void measure(long u){
        // Radix-two FFT over one 1024-frame window; no temporary arrays in the audio callback.
        for(int i=0;i<N;i++){int k=reverse[i];re[k]=signal[(write+i)&(N-1)]*window[i];im[k]=0;}
        for(int len=2;len<=N;len*=2)for(int start=0;start<N;start+=len)for(int q=0;q<len/2;q++){
            int a=start+q,b=a+len/2,k=q*N/len;double r=c[k]*re[b]-s[k]*im[b],v=s[k]*re[b]+c[k]*im[b];
            re[b]=re[a]-r;im[b]=im[a]-v;re[a]+=r;im[a]+=v;
        }
        double sum=1e-12, flux=0;
        for(int k=1;k<N/2;k++){double hz=(double)k*sampleRate/N;if(hz<300||hz>3400)continue;double power=(re[k]*re[k]+im[k]*im[k])/(N*N);sum+=power;double db=Math.max(-200,10*Math.log10(Math.max(power,1e-20)));flux+=Math.max(0,db-prevDb[k]);prevDb[k]=db;}
        t[writeRow()]=u/1000000.0;int pos=(seen-1)%CAP;en[pos]=Math.log(sum);fl[pos]=flux;
    }
    private int writeRow(){int p=seen++%CAP;rows=Math.min(CAP,rows+1);return p;}
    synchronized int count(){return rows;}
    synchronized double first(){return rows==0?-1:t[(seen-rows)%CAP];}
    synchronized double last(){return rows==0?-1:t[(seen-1)%CAP];}
    synchronized int generation(){return generation;}
    synchronized long cpuNs(){return analysisNs;}
    synchronized long decodedBytes(){return bytes;}
    synchronized long digest(){return crc;}
    synchronized long hashedBytes(){return hashBytes;}
    synchronized String format(){return "rate="+sampleRate+",channels="+channels+",encoding="+encoding;}
    synchronized void dump(File f) throws IOException {
        try(FileWriter out=new FileWriter(f)){out.write("pts\tenergy\tflux\n");for(int i=seen-rows;i<seen;i++){int k=i%CAP;out.write(t[k]+"\t"+en[k]+"\t"+fl[k]+"\n");}}
    }
}
