# GNU objcopy doesn't translate x86_64 ELF addends to COFF. Map each PC-relative reference by name.
import struct,re
obj=bytearray(Path("setup.obj").read_bytes())
sym={}
for line in sp.check_output(["objdump","-t","setup.obj"],text=True).splitlines():
 m=re.match(r'\[ *(\d+)\].*0x([a-f0-9]+) (\S+)$',line)
 if m:sym[m[3]]=int(m[1])
sym.update({".bss":sym["child"],".rodata":sym["title"]})
raw,rel,_,n=struct.unpack_from("<IIIH",obj,40)
records=[s.split() for s in sp.check_output(["readelf","-rW","setup.o"],text=True).splitlines() if 'R_X86' in s]
assert len(records)==n
for i,(a,info,kind,val,name,sign,delta) in enumerate(records):
 assert kind in ('R_X86_64_PC32','R_X86_64_PLT32')
 addr=int(a,16)
 assert struct.unpack_from('<I',obj,rel+i*10)[0]==addr
 struct.pack_into('<IH',obj,rel+i*10+4,sym[name],4)
 struct.pack_into('<i',obj,raw+addr,int(sign+delta,16)+4)
Path("setup.obj").write_bytes(obj)
